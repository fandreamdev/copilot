const SERVICE: &str = "com.novelcopilot.desktop";

pub fn store(provider: &str, secret: &str) -> Result<(), String> {
    if provider.trim().is_empty() || secret.trim().is_empty() {
        return Err("provider and credential are required".into());
    }
    let entry =
        keyring::Entry::new(SERVICE, provider).map_err(|_| "credential store unavailable")?;
    entry
        .set_password(secret)
        .map_err(|_| "credential write failed".into())
}

pub fn exists(provider: &str) -> bool {
    keyring::Entry::new(SERVICE, provider)
        .and_then(|entry| entry.get_password())
        .is_ok()
}

pub fn remove(provider: &str) -> Result<(), String> {
    let entry =
        keyring::Entry::new(SERVICE, provider).map_err(|_| "credential store unavailable")?;
    entry
        .delete_credential()
        .map_err(|_| "credential delete failed".into())
}

#[cfg(test)]
mod tests {
    #[test]
    fn credential_source_never_mentions_sqlite_write() {
        let source = include_str!("credentials.rs");
        assert!(!source.contains(&["INSERT", "INTO"].join(" ")));
        assert!(!source.contains(&["Authorization", ":"].join("")));
    }
}
