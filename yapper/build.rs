// Embeds the icon in yapper.exe so Explorer, shortcuts, and the taskbar show
// YAPPER's face. Regenerate icons/ with `python media/make-icons.py`.
fn main() {
    println!("cargo:rerun-if-changed=icons/yapper.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut resource = winresource::WindowsResource::new();
        resource.set_icon("icons/yapper.ico");
        resource.set("ProductName", "YAPPER");
        resource.set("FileDescription", "YAPPER");
        if let Err(error) = resource.compile() {
            // A missing resource compiler shouldn't block the build: the
            // program works the same, just with the default icon.
            println!("cargo:warning=could not embed the icon: {error}");
        }
    }
}
