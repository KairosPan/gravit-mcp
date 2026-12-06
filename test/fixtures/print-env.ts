// prints the variable each env-file fixture sets (env-file.fixture's, then env-news.fixture's): the market script form test reads them
console.log(`${process.env.MARKET_FIXTURE_TOKEN ?? "unset"} ${process.env.MARKET_FIXTURE_NEWS ?? "unset"}`);
