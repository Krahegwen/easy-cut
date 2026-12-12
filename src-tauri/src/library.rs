// Biblioteca de sonidos y efectos: descarga bajo demanda de los ficheros (assets de una release de GitHub) a la
// caché de la app, con progreso, cancelación, reintentos y comprobación del SHA-256; uso sin conexión de lo ya
// descargado y el catálogo actualizado. Solo se descarga de los hosts de las releases de GitHub, por https, y
// con nombres de fichero saneados. Nada de lo descargado se ejecuta: son vídeos, sonidos e imágenes que se
// reproducen o que lee ffmpeg.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::commands::{AppState, CANCELLED};

/// Hosts permitidos (los mismos que LIBRARY_HOSTS de src/domain/library.ts).
pub const ALLOWED_HOSTS: &[&str] = &["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];
/// Tamaño máximo de un fichero de la biblioteca y del catálogo.
const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_CATALOG_BYTES: u64 = 1024 * 1024;
const CATALOG_CACHE: &str = "catalog.json";
const ATTEMPTS: u32 = 3;
const USER_AGENT: &str = concat!("easy-cut/", env!("CARGO_PKG_VERSION"));

/// Descargas en marcha que se pueden cancelar (por id de trabajo, como los procesos).
#[derive(Default)]
pub struct Downloads {
    flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Downloads {
    fn start(&self, job_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.flags.lock().unwrap().insert(job_id.to_string(), flag.clone());
        flag
    }
    fn finish(&self, job_id: &str) {
        self.flags.lock().unwrap().remove(job_id);
    }
    /// Marca la descarga como cancelada (si la hay). La llama cancel_job.
    pub fn cancel(&self, job_id: &str) {
        if let Some(flag) = self.flags.lock().unwrap().get(job_id) {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

/// ¿Es un nombre de fichero seguro? Minúsculas, números, «.», «-» y «_», sin rutas (como SAFE_FILE_NAME en TS).
pub fn is_safe_file_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= 91
        && bytes[0].is_ascii_alphanumeric()
        && !name.contains("..")
        && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_'))
}

pub fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// ¿Se puede descargar de esta URL? (https, sin usuario ni contraseña, y uno de los hosts permitidos).
pub fn is_allowed_url(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().map(|h| ALLOWED_HOSTS.contains(&h)).unwrap_or(false)
}

/// ¿Es un nombre de la caché de la biblioteca (`<16 hex>-<fichero seguro>`)? Para la limpieza de la caché.
pub fn is_safe_cache_name(name: &str) -> bool {
    match name.split_once('-') {
        Some((sha, file)) => sha.len() == 16 && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) && is_safe_file_name(file),
        None => false,
    }
}

/// Nombre en la caché: el principio del SHA-256 delante, para que una versión nueva con el mismo nombre no pise a la vieja.
pub fn cache_file_name(file: &str, sha256: &str) -> String {
    format!("{}-{file}", &sha256[..16])
}

fn library_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let base = if cfg!(debug_assertions) { base.join("pruebas") } else { base };
    let dir = base.join("library");
    fs::create_dir_all(&dir).map_err(|e| format!("No se puede crear la carpeta de la biblioteca: {e}"))?;
    Ok(dir)
}

/// En desarrollo, la carpeta local con los ficheros generados (library/dist del repo, o EASY_CUT_LIBRARY_DIR),
/// para poder usar la biblioteca antes de que exista la release. En la app instalada, nunca.
fn local_source_dir() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    if let Ok(dir) = std::env::var("EASY_CUT_LIBRARY_DIR") {
        let p = PathBuf::from(dir);
        return p.is_dir().then_some(p);
    }
    #[cfg(debug_assertions)]
    {
        let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("library").join("dist");
        if p.is_dir() {
            return Some(p);
        }
    }
    None
}

fn sha256_of(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| format!("No se puede leer {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", hasher.finalize()))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchProgress {
    received: u64,
    total: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    file: String,
    sha256: String,
}

fn check_entry(file: &str, sha256: &str) -> Result<(), String> {
    if !is_safe_file_name(file) {
        return Err(format!("Nombre de fichero de la biblioteca no válido: {file}"));
    }
    if !is_sha256(sha256) {
        return Err("SHA-256 no válido en el catálogo de la biblioteca.".into());
    }
    Ok(())
}

/// Qué ficheros de la biblioteca ya están en la caché (ruta) y cuáles no (null). Sin red: para saber qué se
/// puede usar sin conexión.
#[tauri::command]
pub fn library_status(app: AppHandle, entries: Vec<LibraryEntry>) -> Result<Vec<Option<String>>, String> {
    let dir = library_dir(&app)?;
    Ok(entries
        .iter()
        .map(|e| {
            if check_entry(&e.file, &e.sha256).is_err() {
                return None;
            }
            let p = dir.join(cache_file_name(&e.file, &e.sha256));
            p.is_file().then(|| p.to_string_lossy().into_owned())
        })
        .collect())
}

/// Instala aws-lc-rs como proveedor criptográfico de rustls del proceso si aún no hay ninguno. Es el único
/// proveedor compilado y reqwest ya lo usaría solo; se deja explícito para que no dependa de eso.
pub fn install_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    }
}

fn client() -> Result<reqwest::Client, String> {
    install_crypto_provider();
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        // Las releases de GitHub redirigen a sus servidores de ficheros: cada salto tiene que ser a un host permitido.
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 5 {
                attempt.error("demasiadas redirecciones")
            } else if is_allowed_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("redirección a un sitio no permitido")
            }
        }))
        .build()
        .map_err(|e| e.to_string())
}

/// Clase de fallo al traer un fichero: va como marca al principio del mensaje («offline: …») para que la
/// interfaz diga algo distinto en cada caso (src/domain/library.ts, `libraryFetchFailure`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureKind {
    /// Sin conexión, o el servidor no responde bien (5xx).
    Offline,
    /// El fichero no está publicado (404 y demás 4xx).
    Missing,
    /// Lo descargado no es lo que dice el catálogo (tamaño o SHA-256).
    Mismatch,
}

impl FailureKind {
    pub fn tag(self) -> &'static str {
        match self {
            FailureKind::Offline => "offline",
            FailureKind::Missing => "missing",
            FailureKind::Mismatch => "mismatch",
        }
    }
}

/// Mensaje con su marca: «missing: Este elemento…».
pub fn tagged(kind: FailureKind, msg: &str) -> String {
    format!("{}: {msg}", kind.tag())
}

/// Qué hacer con un código HTTP: nada (2xx), no reintentar (4xx: no está) o reintentar (lo demás).
pub fn status_failure(status: u16) -> Option<FailureKind> {
    match status {
        200..=299 => None,
        400..=499 => Some(FailureKind::Missing),
        _ => Some(FailureKind::Offline),
    }
}

enum Failure {
    /// Merece otro intento (red, servidor ocupado, fichero que no cuadra).
    Retry(String),
    /// No sirve reintentar (no existe, cancelado…).
    Fatal(String),
}

async fn download_once(
    url: &reqwest::Url,
    tmp: &Path,
    expected_bytes: u64,
    expected_sha: &str,
    cancelled: &AtomicBool,
    on_progress: &Channel<FetchProgress>,
) -> Result<(), Failure> {
    let client = client().map_err(Failure::Fatal)?;
    let mut response = client.get(url.clone()).send().await.map_err(|e| Failure::Retry(tagged(FailureKind::Offline, &format!("No hay conexión con el servidor de la biblioteca ({e})."))))?;
    let status = response.status();
    match status_failure(status.as_u16()) {
        None => {}
        Some(FailureKind::Missing) => return Err(Failure::Fatal(tagged(FailureKind::Missing, &format!("Este elemento de la biblioteca no está disponible ({status}).")))),
        Some(kind) => return Err(Failure::Retry(tagged(kind, &format!("El servidor de la biblioteca ha respondido {status}.")))),
    }
    if response.content_length().map(|n| n > MAX_FILE_BYTES).unwrap_or(false) {
        return Err(Failure::Fatal(tagged(FailureKind::Mismatch, "El fichero de la biblioteca es demasiado grande.")));
    }
    let mut file = fs::File::create(tmp).map_err(|e| Failure::Fatal(format!("No se puede guardar el fichero de la biblioteca: {e}")))?;
    let mut hasher = Sha256::new();
    let mut received: u64 = 0;
    let mut last_sent: u64 = 0;
    loop {
        if cancelled.load(Ordering::Relaxed) {
            return Err(Failure::Fatal(CANCELLED.into()));
        }
        let chunk = response.chunk().await.map_err(|e| Failure::Retry(tagged(FailureKind::Offline, &format!("Se ha cortado la descarga ({e})."))))?;
        let Some(chunk) = chunk else { break };
        received += chunk.len() as u64;
        if received > MAX_FILE_BYTES || received > expected_bytes {
            return Err(Failure::Retry(tagged(FailureKind::Mismatch, "El fichero descargado no es el que dice el catálogo (tamaño).")));
        }
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(|e| Failure::Fatal(format!("No se puede guardar el fichero de la biblioteca: {e}")))?;
        // Progreso cada ~64 KB (no inunda el canal).
        if received - last_sent >= 64 * 1024 || received == expected_bytes {
            last_sent = received;
            let _ = on_progress.send(FetchProgress { received, total: expected_bytes });
        }
    }
    file.flush().map_err(|e| Failure::Fatal(e.to_string()))?;
    drop(file);
    if received != expected_bytes {
        return Err(Failure::Retry(tagged(FailureKind::Offline, "El fichero descargado está incompleto.")));
    }
    if format!("{:x}", hasher.finalize()) != expected_sha {
        return Err(Failure::Retry(tagged(FailureKind::Mismatch, "El fichero descargado no es el que dice el catálogo (SHA-256).")));
    }
    Ok(())
}

/// Trae un fichero de la biblioteca a la caché y devuelve su ruta. Si ya está, al momento (también sin red).
/// En desarrollo lo copia de la carpeta local si lo tiene; si no, lo descarga de `url` (solo hosts permitidos),
/// con tres intentos, progreso y cancelación (cancel_job con el mismo `job_id`). Siempre comprueba el SHA-256.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn library_fetch(
    app: AppHandle,
    state: State<'_, AppState>,
    file: String,
    sha256: String,
    bytes: u64,
    url: String,
    job_id: String,
    on_progress: Channel<FetchProgress>,
) -> Result<String, String> {
    check_entry(&file, &sha256)?;
    if bytes == 0 || bytes > MAX_FILE_BYTES {
        return Err("Tamaño no válido en el catálogo de la biblioteca.".into());
    }
    let dir = library_dir(&app)?;
    let dest = dir.join(cache_file_name(&file, &sha256));
    if fs::metadata(&dest).map(|m| m.len() == bytes).unwrap_or(false) {
        return Ok(dest.to_string_lossy().into_owned());
    }
    let tmp = dir.join(format!("{}.part", cache_file_name(&file, &sha256)));

    // Desarrollo: la carpeta local hace de release.
    if let Some(local) = local_source_dir().map(|d| d.join(&file)).filter(|p| p.is_file()) {
        fs::copy(&local, &tmp).map_err(|e| format!("No se puede copiar {}: {e}", local.display()))?;
        let got = sha256_of(&tmp)?;
        if got != sha256 {
            let _ = fs::remove_file(&tmp);
            return Err(tagged(FailureKind::Mismatch, &format!("El fichero local {file} no es el del catálogo (SHA-256): vuelve a generar la biblioteca.")));
        }
        fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
        let _ = on_progress.send(FetchProgress { received: bytes, total: bytes });
        return Ok(dest.to_string_lossy().into_owned());
    }

    let parsed = reqwest::Url::parse(&url).map_err(|_| "La dirección de descarga de la biblioteca no es válida.".to_string())?;
    if !is_allowed_url(&parsed) {
        return Err("La biblioteca solo se descarga de las releases de GitHub.".into());
    }
    let cancelled = state.downloads.start(&job_id);
    let mut last_error = String::new();
    let mut result = Err(String::new());
    for attempt in 0..ATTEMPTS {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(600 * u64::from(attempt) * u64::from(attempt))).await;
        }
        match download_once(&parsed, &tmp, bytes, &sha256, &cancelled, &on_progress).await {
            Ok(()) => {
                result = fs::rename(&tmp, &dest).map(|_| dest.to_string_lossy().into_owned()).map_err(|e| e.to_string());
                break;
            }
            Err(Failure::Fatal(msg)) => {
                last_error = msg;
                break;
            }
            Err(Failure::Retry(msg)) => last_error = msg,
        }
    }
    state.downloads.finish(&job_id);
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(last_error);
    }
    result
}

/// Catálogo actualizado de la release (si hay red y es JSON), guardado en la caché; si no se puede, el último
/// que se guardó; si nunca se descargó, null (la interfaz usa el empaquetado con la app).
#[tauri::command]
pub async fn library_catalog(app: AppHandle, url: String) -> Result<Option<String>, String> {
    let dir = library_dir(&app)?;
    let cached = dir.join(CATALOG_CACHE);
    let fresh = async {
        let parsed = reqwest::Url::parse(&url).ok().filter(is_allowed_url)?;
        let response = client().ok()?.get(parsed).timeout(Duration::from_secs(10)).send().await.ok()?;
        if !response.status().is_success() || response.content_length().map(|n| n > MAX_CATALOG_BYTES).unwrap_or(false) {
            return None;
        }
        let bytes = response.bytes().await.ok()?;
        if bytes.len() as u64 > MAX_CATALOG_BYTES {
            return None;
        }
        let text = String::from_utf8(bytes.to_vec()).ok()?;
        serde_json::from_str::<serde_json::Value>(&text).ok()?;
        Some(text)
    }
    .await;
    if let Some(text) = fresh {
        let _ = crate::files::write_atomic(&cached, text.as_bytes());
        return Ok(Some(text));
    }
    Ok(fs::read_to_string(&cached).ok())
}

#[cfg(test)]
mod tests {
    use super::{cache_file_name, is_allowed_url, is_safe_file_name, is_sha256, status_failure, tagged, FailureKind};

    #[test]
    fn http_status_says_what_failed() {
        assert_eq!(status_failure(200), None);
        assert_eq!(status_failure(206), None);
        assert_eq!(status_failure(404), Some(FailureKind::Missing));
        assert_eq!(status_failure(403), Some(FailureKind::Missing));
        assert_eq!(status_failure(410), Some(FailureKind::Missing));
        assert_eq!(status_failure(500), Some(FailureKind::Offline));
        assert_eq!(status_failure(503), Some(FailureKind::Offline));
    }

    #[test]
    fn failure_messages_carry_their_tag() {
        // La interfaz distingue los casos por estas marcas (src/domain/library.ts).
        assert_eq!(tagged(FailureKind::Offline, "x"), "offline: x");
        assert_eq!(tagged(FailureKind::Missing, "x"), "missing: x");
        assert_eq!(tagged(FailureKind::Mismatch, "x"), "mismatch: x");
    }

    #[test]
    fn only_safe_file_names() {
        assert!(is_safe_file_name("confeti.mp4"));
        assert!(is_safe_file_name("tic-tac.preview.webm"));
        assert!(!is_safe_file_name("../confeti.mp4"));
        assert!(!is_safe_file_name("a..b.mp4"));
        assert!(!is_safe_file_name("C:\\x.mp4"));
        assert!(!is_safe_file_name("sub/x.mp4"));
        assert!(!is_safe_file_name("Mayus.mp4"));
        assert!(!is_safe_file_name(".oculto"));
        assert!(!is_safe_file_name(""));
        assert!(!is_safe_file_name(&"a".repeat(92)));
    }

    #[test]
    fn only_https_from_github_releases() {
        let ok = |s: &str| is_allowed_url(&reqwest::Url::parse(s).unwrap());
        assert!(ok("https://github.com/Krahegwen/easy-cut/releases/download/library-v1/confeti.mp4"));
        assert!(ok("https://objects.githubusercontent.com/github-production-release-asset/1"));
        assert!(ok("https://release-assets.githubusercontent.com/x"));
        assert!(!ok("http://github.com/x"));
        assert!(!ok("https://github.com.evil.example/x"));
        assert!(!ok("https://evil.example/github.com"));
        assert!(!ok("https://user:pass@github.com/x"));
        assert!(!ok("file:///C:/Windows/notepad.exe"));
    }

    #[test]
    fn sha_and_cache_names() {
        let sha = "a".repeat(64);
        assert!(is_sha256(&sha));
        assert!(!is_sha256(&"A".repeat(64)));
        assert!(!is_sha256("abc"));
        assert_eq!(cache_file_name("confeti.mp4", &sha), "aaaaaaaaaaaaaaaa-confeti.mp4");
    }

    /// El proveedor TLS del proceso propone primero el intercambio de claves híbrido poscuántico (si se quita la
    /// feature «prefer-post-quantum» de rustls, pasa al último y los servidores eligen X25519). Sin red.
    #[test]
    fn tls_offers_post_quantum_group_first() {
        super::install_crypto_provider();
        let provider = rustls::crypto::CryptoProvider::get_default().expect("proveedor instalado");
        let groups: Vec<_> = provider.kx_groups.iter().map(|g| g.name()).collect();
        assert_eq!(groups.first(), Some(&rustls::NamedGroup::X25519MLKEM768), "{groups:?}");
    }

    /// Hace el handshake de verdad con los hosts de la biblioteca y del actualizador y con Cloudflare, y dice el
    /// grupo negociado. reqwest no deja leerlo, así que va con rustls directo, con el mismo proveedor del
    /// proceso que instala la app y el verificador del sistema, como reqwest. Para cada host prueba además un
    /// saludo que SOLO ofrece el híbrido: si falla, es que el servidor no lo admite (no es cosa de la app).
    /// Necesita red: `cargo test tls_negotiates -- --ignored --nocapture`.
    #[test]
    #[ignore = "necesita red"]
    fn tls_negotiates_post_quantum_group() {
        use std::io::{Read, Write};
        use std::net::TcpStream;
        use std::sync::Arc;

        use rustls::crypto::{aws_lc_rs, CryptoProvider};
        use rustls::{ClientConfig, ClientConnection, NamedGroup, StreamOwned};
        use rustls_platform_verifier::{BuilderVerifierExt, ConfigVerifierExt};

        fn handshake(config: &Arc<ClientConfig>, host: &str) -> Result<Option<NamedGroup>, String> {
            let conn = ClientConnection::new(config.clone(), host.to_string().try_into().unwrap()).unwrap();
            let sock = TcpStream::connect((host, 443)).map_err(|e| e.to_string())?;
            let mut tls = StreamOwned::new(conn, sock);
            // Una petición mínima fuerza el handshake completo.
            write!(tls, "HEAD / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
            let mut first = [0u8; 1];
            tls.read_exact(&mut first).map_err(|e| e.to_string())?;
            Ok(tls.conn.negotiated_key_exchange_group().map(|g| g.name()))
        }

        super::install_crypto_provider();
        let app = Arc::new(ClientConfig::with_platform_verifier().expect("configuración TLS"));
        let only_pq = Arc::new(
            ClientConfig::builder_with_provider(Arc::new(CryptoProvider {
                kx_groups: vec![aws_lc_rs::kx_group::X25519MLKEM768],
                ..aws_lc_rs::default_provider()
            }))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_platform_verifier()
            .unwrap()
            .with_no_client_auth(),
        );
        let mut results = Vec::new();
        for host in ["cloudflare.com", "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"] {
            let got = handshake(&app, host);
            let supports_pq = handshake(&only_pq, host).is_ok();
            println!("{host}: la app negocia {got:?}; el servidor admite el híbrido: {supports_pq}");
            results.push((host, got, supports_pq));
        }
        // Donde el servidor lo admite, la app tiene que acabar con el híbrido (Cloudflare lo admite seguro).
        for (host, got, supports_pq) in results {
            if supports_pq || host == "cloudflare.com" {
                assert_eq!(got, Ok(Some(NamedGroup::X25519MLKEM768)), "{host}");
            }
        }
    }

    /// Lo mismo, pero por reqwest: Cloudflare dice en `/cdn-cgi/trace` el intercambio de claves que ha visto
    /// (`kex=`). Prueba el cliente de la biblioteca y uno sin nada configurado, como el que crea el actualizador.
    /// Necesita red: `cargo test reqwest_negotiates -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "necesita red"]
    async fn reqwest_negotiates_post_quantum_group() {
        async fn kex(client: &reqwest::Client) -> String {
            let body = client.get("https://cloudflare.com/cdn-cgi/trace").send().await.unwrap().text().await.unwrap();
            body.lines().find_map(|l| l.strip_prefix("kex=")).unwrap_or("?").to_string()
        }
        let updater_like = reqwest::Client::builder().build().unwrap();
        let library = super::client().unwrap();
        let (a, b) = (kex(&updater_like).await, kex(&library).await);
        println!("como el actualizador: kex={a}; biblioteca: kex={b}");
        assert_eq!((a.as_str(), b.as_str()), ("X25519MLKEM768", "X25519MLKEM768"));
    }
}
