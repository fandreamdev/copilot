use std::time::Instant;

use rusqlite::{Connection, params};

fn main() {
    let connection = Connection::open_in_memory().expect("open benchmark database");
    connection
        .execute_batch(
            "CREATE VIRTUAL TABLE unicode_fts USING fts5(body, tokenize='unicode61');
         CREATE VIRTUAL TABLE trigram_fts USING fts5(body, tokenize='trigram');
         CREATE VIRTUAL TABLE bigram_fts USING fts5(body, tokenize='unicode61');",
        )
        .expect("create FTS tables");

    let needles = ["冷库安全", "备用仓库", "青石山门", "社团教室", "右臂旧伤"];
    for index in 0..3_000 {
        let needle = needles[index % needles.len()];
        let body = format!(
            "第{index}场，人物沿着走廊前进，反复确认{needle}的位置和当前状态，随后记录线索。"
        );
        connection
            .execute("INSERT INTO unicode_fts(body) VALUES (?1)", [&body])
            .unwrap();
        connection
            .execute("INSERT INTO trigram_fts(body) VALUES (?1)", [&body])
            .unwrap();
        connection
            .execute(
                "INSERT INTO bigram_fts(body) VALUES (?1)",
                [application_bigrams(&body)],
            )
            .unwrap();
    }

    for (name, table, transform) in [
        ("unicode61", "unicode_fts", false),
        ("trigram", "trigram_fts", false),
        ("application_bigram", "bigram_fts", true),
    ] {
        let started = Instant::now();
        let mut found = 0_i64;
        for _ in 0..100 {
            for query in needles {
                let query = if transform {
                    application_bigrams(query)
                } else {
                    query.to_owned()
                };
                found += connection
                    .query_row(
                        &format!("SELECT count(*) FROM {table} WHERE {table} MATCH ?1"),
                        params![query],
                        |row| row.get::<_, i64>(0),
                    )
                    .unwrap();
            }
        }
        println!(
            "{name}: total_hits={found}, queries=500, elapsed_ms={:.3}",
            started.elapsed().as_secs_f64() * 1000.0
        );
    }
}

fn application_bigrams(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    chars
        .windows(2)
        .map(|window| window.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join(" ")
}
