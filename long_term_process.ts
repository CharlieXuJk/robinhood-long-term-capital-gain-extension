/**
 * long_term_proceeds.ts
 *
 * Usage:
 *   npm install csv-parse dayjs
 *   npx ts-node long_term_proceeds.ts /path/to/your/robinhood_transactions1.csv /path/to/your/robinhood_transactions2.csv [...]
 *   or
 *   npx ts-node long_term_proceeds.ts --files file1.csv file2.csv [...]
 *
 * Output: JSON printed to stdout, mapping symbol -> { soldLongTerm: number, sellableLongTerm: number, sellableLongTermQuantity: number } (in USD).
 * - soldLongTerm: Amount already sold that qualifies as long-term capital gains
 * - sellableLongTerm: Current market value of holdings that can be sold as long-term gains
 * - sellableLongTermQuantity: Number of shares that can be sold as long-term gains
 *
 * Notes:
 * - Supports multiple CSV files with different date ranges - data will be merged chronologically
 * - Assumes CSV has header including these columns:
 *   "Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"
 *   (This matches the Robinhood CSV format you provided.)
 * - Uses FIFO matching of buy lots to sells across all files.
 * - Long-term if holding >= 365 days. Change LONG_TERM_DAYS below if you prefer different rule.
 * - Uses most recent price from CSV as current market price for sellable calculations.
 * - Files are processed in the order provided and merged chronologically by Activity Date.
 */

import fs from "fs";
import path from "path";
import { parse } from "csv-parse/sync";
import dayjs from "dayjs";

type Row = {
  "Activity Date": string;
  "Process Date"?: string;
  "Settle Date"?: string;
  Instrument: string; // symbol or blank for ACH etc
  Description?: string;
  "Trans Code": string; // e.g., Buy, Sell, ACH, CDIV, etc
  Quantity: string; // may be blank
  Price?: string; // string like "$233.45"
  Amount?: string; // string like "$387.57" or "($10.00)"
  _sourceFile?: string; // internal field to track which CSV file this row came from
};

const LONG_TERM_DAYS = 365;

function parseMoney(s: string | undefined): number {
  if (!s || s.trim() === "") return 0;
  // remove parentheses, $ and commas, convert to number
  const neg = s.includes("(") && s.includes(")");
  const cleaned = s.replace(/[(),\$]/g, "").replace(/\s/g, "");
  const v = parseFloat(cleaned || "0");
  return neg ? -v : v;
}

function parseQty(s: string | undefined): number {
  if (!s || s.trim() === "") return 0;
  return parseFloat(s.replace(/,/g, ""));
}

function parsePrice(s: string | undefined): number {
  if (!s || s.trim() === "") return 0;
  return parseMoney(s);
}

function isoFromMMDDYYYY(s: string): string {
  // Robinhood activity date format appears like "9/12/2025"
  // dayjs can parse "M/D/YYYY"
  return dayjs(s, ["M/D/YYYY", "MM/DD/YYYY"]).format("YYYY-MM-DD");
}

function parseCSVFile(filePath: string): Row[] {
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(2);
  }
  
  console.log(`Processing file: ${filePath}`);
  const raw = fs.readFileSync(filePath, { encoding: "utf8" });

  // parse with csv-parse synchronous; it handles quoted multiline fields
  const records = parse(raw, {
    columns: true,
    skip_empty_lines: true,
    relax_quotes: true,
    trim: true,
    relax_column_count: true,   // 👈 allow inconsistent columns
    on_record: (record) => {
      // filter out rows that are completely empty
      if (Object.values(record).every(v => v === "")) {
        return null; // drop this row
      }
      // Add source file information
      (record as any)._sourceFile = path.basename(filePath);
      return record;
    }
  }) as Row[];

  return records;
}

function parseCommandLineArgs(): string[] {
  const args = process.argv.slice(2);
  
  // Handle --files flag
  if (args[0] === "--files") {
    return args.slice(1);
  }
  
  // Handle positional arguments (backward compatibility)
  return args.length > 0 ? args : ["./transactions.csv"];
}

function validateCSVFormat(records: Row[], fileName: string): boolean {
  if (records.length === 0) {
    console.warn(`Warning: ${fileName} contains no data rows`);
    return true;
  }
  
  const firstRow = records[0];
  const requiredColumns = ["Activity Date", "Instrument", "Trans Code", "Quantity"];
  
  for (const col of requiredColumns) {
    if (!(col in firstRow)) {
      console.error(`Error: ${fileName} is missing required column: ${col}`);
      return false;
    }
  }
  
  return true;
}

function main() {
  const csvPaths = parseCommandLineArgs();
  
  if (csvPaths.length === 0) {
    console.error("No CSV files provided. Usage:");
    console.error("  npx ts-node long_term_proceeds.ts file1.csv file2.csv [...]");
    console.error("  npx ts-node long_term_proceeds.ts --files file1.csv file2.csv [...]");
    process.exit(1);
  }

  // Parse all CSV files and merge records
  let allRecords: Row[] = [];
  const fileStats: Array<{ fileName: string; recordCount: number; dateRange: { start: string; end: string } }> = [];
  
  for (const csvPath of csvPaths) {
    const records = parseCSVFile(csvPath);
    
    if (!validateCSVFormat(records, csvPath)) {
      process.exit(1);
    }
    
    if (records.length > 0) {
      // Calculate date range for this file
      const dates = records
        .map(r => r["Activity Date"])
        .filter(d => d && d.trim() !== "")
        .map(d => isoFromMMDDYYYY(d))
        .sort();
      
      fileStats.push({
        fileName: path.basename(csvPath),
        recordCount: records.length,
        dateRange: {
          start: dates[0] || "unknown",
          end: dates[dates.length - 1] || "unknown"
        }
      });
      
      allRecords = allRecords.concat(records);
    }
  }

  if (allRecords.length === 0) {
    console.error("No valid transaction records found in any of the provided files");
    process.exit(1);
  }

  // Print file processing summary
  console.log(`\nProcessed ${csvPaths.length} CSV file(s) with ${allRecords.length} total records:`);
  for (const stat of fileStats) {
    console.log(`  ${stat.fileName}: ${stat.recordCount} records (${stat.dateRange.start} to ${stat.dateRange.end})`);
  }
  console.log();

  // Per-symbol buy lots (FIFO). Each lot: { qtyRemaining, buyDate (YYYY-MM-DD), costPerShare }
  type Lot = { qty: number; buyDateISO: string; costPerShare: number; totalCost: number };
  const lotsBySymbol = new Map<string, Lot[]>();

  // Track long-term proceeds by symbol
  const longTermProceeds = new Map<string, number>();
  const shortTermProceeds = new Map<string, number>();
  
  // Track current market prices for each symbol (most recent price from CSV)
  const currentPrices = new Map<string, number>();

  // We process records in chronological order by Activity Date across all files
  const withParsedDates = allRecords.map(r => {
    const dt = r["Activity Date"] ? isoFromMMDDYYYY(r["Activity Date"]) : "";
    return { r, dt };
  });
  withParsedDates.sort((a, b) => (a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0));

  for (const { r, dt } of withParsedDates) {
    const symbol = (r.Instrument || "").trim();
    const tx = (r["Trans Code"] || "").trim();
    const qty = parseQty(r.Quantity);
    const price = parsePrice(r.Price);
    const amount = parseMoney(r.Amount);

    if (!symbol) {
      // skip non-instrument rows (ACH, deposits, etc)
      continue;
    }

    if (tx.toLowerCase() === "buy") {
      // create a lot
      const costPerShare = price || (qty !== 0 ? Math.abs(amount) / qty : 0);
      const totalCost = costPerShare * qty;
      const lot: Lot = { qty, buyDateISO: dt, costPerShare, totalCost };
      if (!lotsBySymbol.has(symbol)) lotsBySymbol.set(symbol, []);
      lotsBySymbol.get(symbol)!.push(lot);
      
      // Update current price for this symbol
      if (price > 0) {
        currentPrices.set(symbol, price);
      }
    } else if (tx.toLowerCase() === "sell") {
      // We will match qty against earliest lots (FIFO)
      let remainingToSell = qty;
      // Use 'amount' as gross proceeds for the whole sell row; if price is present, we also compute per-share proceeds.
      // We'll allocate proceeds proportionally to matched lot quantities.
      const grossProceeds = Math.abs(amount); // positive
      const perShareProceeds = price || (qty !== 0 ? grossProceeds / qty : 0);
      
      // Update current price for this symbol
      if (price > 0) {
        currentPrices.set(symbol, price);
      }

      if (!lotsBySymbol.has(symbol)) {
        // Selling with no prior recorded buys in CSV — treat as zero-cost lots (or skip)
        // We'll treat them as lots with buyDate = sell date (so they are short-term, zero holding).
        // But better to create a dummy lot with zero cost and buyDate = sellDate
        lotsBySymbol.set(symbol, []);
      }

      const lotQueue = lotsBySymbol.get(symbol)!;

      // compute approach: as we allocate matchedQty from lots, we attribute proceeds = matchedQty * perShareProceeds
      while (remainingToSell > 0 && lotQueue.length > 0) {
        const lot = lotQueue[0];
        const matchedQty = Math.min(remainingToSell, lot.qty);
        const matchedProceeds = matchedQty * perShareProceeds;

        // compute holding days
        const buyDate = dayjs(lot.buyDateISO, "YYYY-MM-DD");
        const sellDate = dayjs(dt, "YYYY-MM-DD");
        const days = sellDate.diff(buyDate, "day");

        if (days >= LONG_TERM_DAYS) {
          longTermProceeds.set(symbol, (longTermProceeds.get(symbol) || 0) + matchedProceeds);
        } else {
          shortTermProceeds.set(symbol, (shortTermProceeds.get(symbol) || 0) + matchedProceeds);
        }

        // reduce lot
        lot.qty -= matchedQty;
        remainingToSell -= matchedQty;
        // if lot exhausted, shift
        if (lot.qty <= 1e-12) {
          lotQueue.shift();
        }
      }

      // If still remainingToSell > 0 after exhausting lots, treat the remainder as unknown lots (assume short-term)
      if (remainingToSell > 0) {
        const remainderProceeds = remainingToSell * perShareProceeds;
        shortTermProceeds.set(symbol, (shortTermProceeds.get(symbol) || 0) + remainderProceeds);
        remainingToSell = 0;
      }
    } else {
      // ignore other trans codes (e.g., CDIV, ACH, Transfers). You can extend behavior for splits, dividends, etc.
      continue;
    }
  }

  // Calculate sellable long-term amounts and quantities for each symbol
  function calculateSellableLongTerm(symbol: string, lots: Lot[], currentPrice: number): { value: number; quantity: number } {
    const today = dayjs().add(1, 'day').format("YYYY-MM-DD");
    let sellableValue = 0;
    let sellableQuantity = 0;
    
    for (const lot of lots) {
      if (lot.qty > 0) {
        const buyDate = dayjs(lot.buyDateISO, "YYYY-MM-DD");
        const todayDate = dayjs(today, "YYYY-MM-DD");
        const days = todayDate.diff(buyDate, "day");
        
        if (days >= LONG_TERM_DAYS) {
          sellableValue += lot.qty * currentPrice;
          sellableQuantity += lot.qty;
        }
      }
    }
    
    return { value: sellableValue, quantity: sellableQuantity };
  }

  // Prepare output with both sold long-term proceeds and sellable long-term amounts
  const result: Record<string, { soldLongTerm: number; sellableLongTerm: number; sellableLongTermQuantity: number }> = {};
  
  // Get all symbols that have either sold proceeds or remaining lots
  const allSymbols = new Set([...longTermProceeds.keys(), ...shortTermProceeds.keys(), ...lotsBySymbol.keys()]);
  
  for (const symbol of allSymbols) {
    const soldLongTerm = longTermProceeds.get(symbol) || 0;
    const currentPrice = currentPrices.get(symbol) || 0;
    const lots = lotsBySymbol.get(symbol) || [];
    const sellableData = currentPrice > 0 ? calculateSellableLongTerm(symbol, lots, currentPrice) : { value: 0, quantity: 0 };
    
    result[symbol] = {
      soldLongTerm: Math.round((soldLongTerm + Number.EPSILON) * 100) / 100,
      sellableLongTerm: Math.round((sellableData.value + Number.EPSILON) * 100) / 100,
      sellableLongTermQuantity: Math.round((sellableData.quantity + Number.EPSILON) * 1000000) / 1000000 // Round to 6 decimal places for precision
    };
  }

  // Print summary information
  console.log("Tomorrow's date:", dayjs().add(1, 'day').format("YYYY-MM-DD"));
  console.log("Long-term threshold:", LONG_TERM_DAYS, "days");
  console.log("Total symbols processed:", Object.keys(result).length);
  console.log();
  
  console.log(JSON.stringify(result, null, 2));
}

main();
