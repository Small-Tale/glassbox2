use std::{env, path::Path, process};

fn main() {
    let arguments: Vec<_> = env::args().skip(1).collect();
    let [flag, path, command, ..] = arguments.as_slice() else {
        process::exit(1);
    };
    if flag != "-C" || !Path::new(path).join("hotsheet-store.json").is_file() || command != "ls" {
        process::exit(1);
    }

    let mut rows = vec![(
        "FN-7RX6CA".to_owned(),
        "not_started",
        "Verify the release guide".to_owned(),
    )];
    rows.extend((0..9).map(|number| {
        (
            format!("FN-80C10{number}"),
            "started",
            format!("Review sample {number}"),
        )
    }));
    rows.push((
        "FN-4QX8M2".to_owned(),
        "started",
        "Make review bundle writes atomic".to_owned(),
    ));
    let text = arguments
        .iter()
        .find_map(|value| value.strip_prefix("--text="));
    let matches: Vec<_> = rows
        .into_iter()
        .filter(|(_, _, title)| {
            text.is_none_or(|query| title.to_lowercase().contains(&query.to_lowercase()))
        })
        .collect();
    if matches.is_empty() {
        println!("(no tickets)");
    }
    for (slug, status, title) in matches {
        println!(" ● {slug}   {status}   {title}");
    }
}
