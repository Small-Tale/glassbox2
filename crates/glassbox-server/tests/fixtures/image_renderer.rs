use std::io::{Read, Write};

fn main() {
    let mut request = String::new();
    std::io::stdin().read_to_string(&mut request).unwrap();
    assert!(request.contains(r#""version":2"#));
    assert!(std::env::current_dir().unwrap().read_dir().unwrap().next().is_none());
    if request.contains(r#""source_base64":"b3ZlcnNpemVk""#) {
        let chunk = [b'X'; 64 * 1024];
        let mut output = std::io::stdout().lock();
        for _ in 0..100 {
            if output.write_all(&chunk).is_err() {
                break;
            }
        }
        return;
    }
    if request.contains(r#""source_base64":"YmFkLXByZXZpZXc=""#) {
        println!(r#"{{"version":2,"outcome":{{"status":"rendered","image":{{"content_type":"text/html","data_base64":"PGI+eDwvYj4="}}}}}}"#);
        return;
    }
    if request.contains(r#""source_base64":"c3RhdGljLXJlcG9ydA==""#)
        || (!cfg!(renderer_fixture_image_only) && request.contains(r#""accept_html":true"#)
            && (request.contains(r#""source_base64":"AP8Q""#)
                || request.contains(r#""source_base64":"YXR0YWNobWVudC1ub3Rl""#)))
    {
        println!(r#"{{"version":2,"outcome":{{"status":"rendered_html","document":{{"content_type":"text/html","data_base64":"PGgxPlN0YXRpYyByZXBvcnQ8L2gxPjxzY3JpcHQ+YWN0aXZlIGNvbnRlbnQ8L3NjcmlwdD48YSBocmVmPSJodHRwczovL2V4YW1wbGUuaW52YWxpZC9uZXh0Ij5EZXRhaWxzPC9hPg=="}}}}}}"#);
        return;
    }
    let expected = if request.contains(r#""source_base64":"AP8Q""#) {
        assert!(request.contains(r#""content_type":null"#));
        r#""extension":"psd""#
    } else if request.contains(r#""source_base64":"YXR0YWNobWVudC1ub3Rl""#) {
        assert!(request.contains(r#""content_type":"text/plain""#));
        r#""extension":"txt""#
    } else {
        println!(r#"{{"version":2,"outcome":{{"status":"unavailable"}}}}"#);
        return;
    };
    assert!(request.contains(expected));
    println!(r#"{{"version":2,"outcome":{{"status":"rendered","image":{{"content_type":"image/svg+xml","data_base64":"PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMTgwIiB2aWV3Qm94PSIwIDAgNDgwIDE4MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIxODAiIGZpbGw9IiNkY2U5ZmIiLz48dGV4dCB4PSIzNiIgeT0iOTgiIGZpbGw9IiMyMjNkNjIiIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiBmb250LXNpemU9IjI2Ij5SZW5kZXJlciBwcmV2aWV3IGZpeHR1cmU8L3RleHQ+PC9zdmc+"}}}}}}"#);
}
