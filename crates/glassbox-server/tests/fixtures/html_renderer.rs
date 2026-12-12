use std::io::Read;

fn main() {
    let mut request = String::new();
    std::io::stdin().read_to_string(&mut request).unwrap();
    assert!(request.contains(r#""version":2"#));
    assert!(request.contains(r#""accept_html":true"#));
    let document = if request.contains(r#""source_base64":"aW52YWxpZC1odG1s""#) {
        "/w=="
    } else {
        "PGgxPlN0YXRpYyByZXBvcnQ8L2gxPjxwPlF1YXJ0ZXJseSByZXN1bHRzICZhbXA7IG5vdGVzLjwvcD4KPHRhYmxlPjxjYXB0aW9uPlRvdGFsczwvY2FwdGlvbj48dHI+PHRoIHNjb3BlPSJjb2wiPlJlZ2lvbjwvdGg+PHRoIHNjb3BlPSJjb2wiPkNvdW50PC90aD48L3RyPjx0cj48dGQ+Tm9ydGg8L3RkPjx0ZD4xNDwvdGQ+PC90cj48L3RhYmxlPgo8aW1nIHNyYz0iZGF0YTppbWFnZS9wbmc7YmFzZTY0LGlWQk9SdzBLR2dvQUFBQU5TVWhFVWdBQUFHQUFBQUE0Q0FJQUFBQ05KMnIxQUFBQWZrbEVRVlI0MnUzWlFRMEFJQXdEd0VsRUNacVF3eHNIT0ptSmtTemtrZ3JvN3RuRm1Lc2srOXlTZE9zVGdBQUJBZ1FJRUNCQWdBQUJBZ1FJVUR1Z1h3K3I2Z01JRUNCQWdBQUJBZ1FJRUNCQWdBRDFBekozMklNQUFRSUVDQkFnUUlBQUFRSUVDSkRmdkQwSUVDQkFnQUFCQWdRSUVDQkFnQUFCZXRvbkFiNUthTm56VndVSEFBQUFBRWxGVGtTdVFtQ0MiIGFsdD0iRW1iZWRkZWQgc2FtcGxlIj4KPGltZyBzcmM9Imh0dHBzOi8vcHJldmlldy5leGFtcGxlLmludmFsaWQvYXNzZXQucG5nIiBhbHQ9IkV4dGVybmFsIGZpeHR1cmUiPgo8cD48YSBocmVmPSJodHRwczovL3ByZXZpZXcuZXhhbXBsZS5pbnZhbGlkL2xpbmsiIHRhcmdldD0iX2JsYW5rIj5FeHRlcm5hbCByZWZlcmVuY2U8L2E+PC9wPgo8bWV0YSBodHRwLWVxdWl2PSJyZWZyZXNoIiBjb250ZW50PSIwO3VybD1odHRwczovL3ByZXZpZXcuZXhhbXBsZS5pbnZhbGlkL3JlZGlyZWN0Ij4KPGZvcm0gYWN0aW9uPSJodHRwczovL3ByZXZpZXcuZXhhbXBsZS5pbnZhbGlkL3N1Ym1pdCI+PGJ1dHRvbj5TdWJtaXQ8L2J1dHRvbj48L2Zvcm0+CjxzY3JpcHQ+c3ludGhldGljIHNjcmlwdCBtYXJrZXI8L3NjcmlwdD4="
    };
    println!(r#"{{"version":2,"outcome":{{"status":"rendered_html","document":{{"content_type":"text/html","data_base64":"{document}"}}}}}}"#);
}
