mod common;

// A separate test binary keeps HTTP fixtures from acquiring the ephemeral
// port between stopping the embedded host and rebinding its address.
#[tokio::test]
async fn embedding_host_releases_its_listener_when_stopped() {
    common::isolated_home();
    let host = glassbox_server::LocalHost::start(None).await.unwrap();
    let address = host.address();
    assert!(tokio::net::TcpListener::bind(address).await.is_err());

    host.stop().await.unwrap();

    let _replacement = tokio::net::TcpListener::bind(address)
        .await
        .expect("the stopped host releases its listener");
}

#[test]
fn gb2_nctnqj_in_process_hosts_keep_every_store_out_of_the_real_home() {
    let home = common::isolated_home();
    assert!(home.starts_with(std::env::temp_dir()), "{}", home.display());
    for variable in common::STORE_VARIABLES {
        let directory = std::path::PathBuf::from(std::env::var_os(variable).expect(variable));
        assert!(
            directory.starts_with(home),
            "{variable} is {}",
            directory.display()
        );
        if let Some(real) = std::env::home_dir() {
            assert!(
                !directory.starts_with(real.join(".glassbox2")),
                "{variable} must not use the real home"
            );
        }
    }
}
