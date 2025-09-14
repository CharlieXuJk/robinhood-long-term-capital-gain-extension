// Content script for Robinhood Orders/History page
// Assumes DOM structure with data-testid attributes (may change, adjust selectors!)

type Transaction = {
    date: string;
    ticker: string;
    side: string;
    quantity: string;
    price: string;
  };
  
  // Helper: wait
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  
  // Auto-scroll until no more content loads
  async function autoScroll(): Promise<void> {
    let lastHeight = 0;
    let sameCount = 0;
  
    while (sameCount < 3) {
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(1500);
  
      const newHeight = document.body.scrollHeight;
      if (newHeight === lastHeight) {
        sameCount++;
      } else {
        sameCount = 0;
        lastHeight = newHeight;
      }
    }
  }
  
  // Scrape transactions
  function scrapeTransactions(): Transaction[] {
    const rows = document.querySelectorAll('[data-testid="OrderRow"]');
    const transactions: Transaction[] = [];
  
    rows.forEach((row) => {
      const side = (row.querySelector('[data-testid="OrderRow-side"]') as HTMLElement)?.innerText.trim() ?? "";
      const qty = (row.querySelector('[data-testid="OrderRow-quantity"]') as HTMLElement)?.innerText.trim() ?? "";
      const price = (row.querySelector('[data-testid="OrderRow-price"]') as HTMLElement)?.innerText.trim() ?? "";
      const date = (row.querySelector('[data-testid="OrderRow-date"]') as HTMLElement)?.innerText.trim() ?? "";
      const ticker = (row.querySelector('[data-testid="OrderRow-symbol"]') as HTMLElement)?.innerText.trim() ?? "";
  
      if (date && ticker) {
        transactions.push({ date, ticker, side, quantity: qty, price });
      }
    });
  
    return transactions;
  }
  
  // Convert to CSV
  function toCSV(transactions: Transaction[]): string {
    const header = "Date,Ticker,Side,Quantity,Price";
    const rows = transactions.map(
      (t) => `${t.date},${t.ticker},${t.side},${t.quantity},${t.price}`
    );
    return [header, ...rows].join("\n");
  }
  
  // Main run
  (async function run() {
    console.log("📜 Starting Robinhood transaction scrape...");
    await autoScroll();
    const txs = scrapeTransactions();
    console.log("✅ Found", txs.length, "transactions");
    console.log("JSON result:", txs);
    console.log("CSV result:\n", toCSV(txs));
  })();
  