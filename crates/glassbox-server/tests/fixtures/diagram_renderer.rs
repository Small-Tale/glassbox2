use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    if input.contains("cannot-render") {
        println!(r#"{{"version":1,"outcome":{{"status":"unavailable"}}}}"#);
        return;
    }
    assert!(["graphviz", "mermaid", "plantuml"]
        .iter()
        .any(|name| input.contains(name)));
    // GB2-8YY3TM: report the Java path the host handed over, so tests can see which source won.
    let java = std::env::var("GLASSBOX_JAVA_EXECUTABLE")
        .unwrap_or_default()
        .replace(['\\', '"', '<', '>'], "/");
    println!(
        r##"{{"version":1,"outcome":{{"status":"rendered","svg":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"260\" height=\"100\"><desc>java:{java}</desc><rect width=\"260\" height=\"100\" fill=\"#dbe8ff\"/><text x=\"28\" y=\"56\" fill=\"#315080\">Diagram fixture</text><script>window.diagramScriptRan = true</script></svg>"}}}}"##
    );
}
