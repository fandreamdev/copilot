use novel_copilot_lib::infrastructure::credentials;

fn main() {
    let provider = "phase0-disposable-probe";
    let synthetic = format!("phase0-{}", ulid::Ulid::new());
    credentials::store(provider, &synthetic).expect("write Windows Credential Manager");
    assert!(
        credentials::exists(provider),
        "credential was not readable through adapter"
    );
    credentials::remove(provider).expect("remove disposable credential");
    assert!(
        !credentials::exists(provider),
        "disposable credential was not removed"
    );
    println!(
        "Windows Credential Manager write/exist/delete probe passed; disposable entry removed."
    );
}
