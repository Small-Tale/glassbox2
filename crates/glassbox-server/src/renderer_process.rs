use std::io;
use std::process::Stdio;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

pub(crate) async fn exchange(
    mut command: Command,
    request: &[u8],
    output_limit: usize,
) -> io::Result<Vec<u8>> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child.stdin.take().expect("piped renderer stdin");
    let mut stdout = child
        .stdout
        .take()
        .expect("piped renderer stdout")
        .take(output_limit as u64 + 1);
    let mut output = Vec::new();
    tokio::try_join!(
        async move {
            stdin.write_all(request).await?;
            stdin.shutdown().await
        },
        async {
            stdout.read_to_end(&mut output).await?;
            if output.len() > output_limit {
                return Err(io::Error::other(
                    "The renderer returned an oversized response",
                ));
            }
            Ok(())
        },
    )?;
    if !child.wait().await?.success() {
        return Err(io::Error::other("The renderer exited unsuccessfully"));
    }
    Ok(output)
}
