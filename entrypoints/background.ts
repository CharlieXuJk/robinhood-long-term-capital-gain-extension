declare const chrome: any;

// Types for our data structures
interface TransactionRow {
  "Activity Date": string;
  "Process Date": string;
  "Settle Date": string;
  "Instrument": string;
  "Description": string;
  "Trans Code": string;
  "Quantity": string;
  "Price": string;
  "Amount": string;
}

interface Lot {
  qty: number;
  buyDateISO: string;
  price: number;
}

interface LongTermData {
  soldLongTerm: number;
  sellableLongTerm: number;
  currentPrice: number;
  totalShares: number;
  longTermShares: number;
}

// Helper functions
function parseMoney(moneyStr: string): number {
  return parseFloat(moneyStr.replace(/[$,]/g, '')) || 0;
}

function parseQty(qtyStr: string): number {
  return parseFloat(qtyStr.replace(/,/g, '')) || 0;
}

function parsePrice(priceStr: string): number {
  return parseFloat(priceStr.replace(/[$,]/g, '')) || 0;
}

function isoFromMMDDYYYY(dateStr: string): string {
  const [month, day, year] = dateStr.split('/');
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

// Global calculation logic - processes ALL transactions like the original script
function calculateAllLongTermData(allTransactions: TransactionRow[]): Map<string, LongTermData> {
  const LONG_TERM_DAYS = 365;
  const lotsBySymbol = new Map<string, Lot[]>();
  const currentPrices = new Map<string, number>();
  const longTermProceeds = new Map<string, number>();
  const shortTermProceeds = new Map<string, number>();

  console.log(`🔍 Processing ALL ${allTransactions.length} transactions globally`);

  // Sort transactions chronologically like the original script
  const withParsedDates = allTransactions.map(r => {
    const dt = r["Activity Date"] ? isoFromMMDDYYYY(r["Activity Date"]) : "";
    return { r, dt };
  });
  withParsedDates.sort((a, b) => (a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0));

  // Process transactions in chronological order
  for (const { r, dt } of withParsedDates) {
    const symbol = (r.Instrument || "").trim().toUpperCase();
    const tx = (r["Trans Code"] || "").trim();
    const qty = parseQty(r.Quantity);
    const price = parsePrice(r.Price);
    const amount = parseMoney(r.Amount);

    if (!symbol) continue;

    console.log(`📝 Processing ${tx}: ${qty} shares at $${price} for ${symbol}`);

    if (tx.toLowerCase() === "buy" && qty > 0) {
      // Create a lot
      const costPerShare = price || (qty !== 0 ? Math.abs(amount) / qty : 0);
      const totalCost = costPerShare * qty;
      const lot: Lot = { qty, buyDateISO: dt, price: costPerShare };
      
      if (!lotsBySymbol.has(symbol)) lotsBySymbol.set(symbol, []);
      lotsBySymbol.get(symbol)!.push(lot);
      
      // Update current price for this symbol
      if (price > 0) {
        currentPrices.set(symbol, price);
      }
      console.log(`✅ Added buy lot: ${qty} shares at $${costPerShare} on ${dt}`);
    } else if (tx.toLowerCase() === "sell" && qty > 0) {
      // FIFO processing like the original script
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

        // compute holding days using dayjs-like calculation
        const buyDate = new Date(lot.buyDateISO);
        const sellDate = new Date(dt);
        const daysDiff = sellDate.getTime() - buyDate.getTime();
        const days = Math.floor(daysDiff / (1000 * 60 * 60 * 24));

        console.log(`📅 Sell: ${dt}, Buy: ${lot.buyDateISO}, Days: ${days}, Long-term: ${days >= LONG_TERM_DAYS}`);

        if (days >= LONG_TERM_DAYS) {
          longTermProceeds.set(symbol, (longTermProceeds.get(symbol) || 0) + matchedProceeds);
          console.log(`💰 Added to long-term proceeds: ${matchedQty} * $${perShareProceeds} = $${matchedProceeds}`);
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
    }
  }

  // Calculate sellable long-term amounts for each symbol
  const results = new Map<string, LongTermData>();
  
  for (const [symbol, lots] of lotsBySymbol) {
    const currentPrice = currentPrices.get(symbol) || 0;
    const totalShares = lots.reduce((sum, lot) => sum + lot.qty, 0);
    
    let longTermShares = 0;
    let sellableLongTerm = 0;
    const today = new Date();
    
    for (const lot of lots) {
      if (lot.qty > 0) {
        const buyDate = new Date(lot.buyDateISO);
        const daysDiff = today.getTime() - buyDate.getTime();
        const days = Math.floor(daysDiff / (1000 * 60 * 60 * 24));
        
        if (days >= LONG_TERM_DAYS) {
          longTermShares += lot.qty;
          sellableLongTerm += lot.qty * currentPrice;
        }
      }
    }

    results.set(symbol, {
      soldLongTerm: Math.round(((longTermProceeds.get(symbol) || 0) + Number.EPSILON) * 100) / 100,
      sellableLongTerm: Math.round((sellableLongTerm + Number.EPSILON) * 100) / 100,
      currentPrice: Math.round((currentPrice + Number.EPSILON) * 100) / 100,
      totalShares: Math.round((totalShares + Number.EPSILON) * 10000) / 10000,
      longTermShares: Math.round((longTermShares + Number.EPSILON) * 10000) / 10000
    });
  }

  return results;
}

export default defineBackground(() => {
  console.log('🚀 Robinhood Long-Term Calculator background script loaded', { id: chrome.runtime.id });
  
  // Storage for transaction data
  let transactionData: TransactionRow[] = [];
  let isDataLoaded = false;

  // Global calculation cache
  let globalCalculationCache: Map<string, LongTermData> | null = null;

  // Load data from storage on startup
  const loadStoredData = async () => {
    try {
      const result = await chrome.storage.local.get(['transactionData', 'isDataLoaded', 'globalCalculationCache']);
      if (result.transactionData && result.isDataLoaded) {
        transactionData = result.transactionData;
        isDataLoaded = result.isDataLoaded;
        console.log(`📂 Loaded ${transactionData.length} transactions from storage`);
        
        // Load cached calculation if available
        if (result.globalCalculationCache) {
          globalCalculationCache = new Map(Object.entries(result.globalCalculationCache));
          console.log(`📂 Loaded cached calculation for ${globalCalculationCache.size} symbols`);
        }
      }
    } catch (error) {
      console.error('Error loading stored data:', error);
    }
  };

  // Save data to storage
  const saveData = async () => {
    try {
      await chrome.storage.local.set({
        transactionData: transactionData,
        isDataLoaded: isDataLoaded
      });
      console.log('💾 Data saved to storage');
    } catch (error) {
      console.error('Error saving data:', error);
    }
  };

  // Save cache to storage
  const saveCacheToStorage = async (cache: Map<string, LongTermData>) => {
    try {
      const cacheObject = Object.fromEntries(cache);
      await chrome.storage.local.set({ globalCalculationCache: cacheObject });
      console.log('💾 Global calculation cache saved to storage');
    } catch (error) {
      console.error('Error saving cache to storage:', error);
    }
  };

  // Load data on startup
  loadStoredData();

  // Listen for messages from content scripts and popup
  chrome.runtime.onMessage.addListener(async (request: any, sender: any, sendResponse: any) => {
    console.log('Background received message:', request);

    // Ensure we always send a response
    const sendError = (error: string) => {
      console.error('Background error:', error);
      sendResponse({ success: false, error });
    };

    const sendSuccess = (data: any = {}) => {
      console.log('Background success:', data);
      sendResponse({ success: true, ...data });
    };

    try {
      switch (request.action) {
      case 'ping':
        sendSuccess({ message: 'pong', timestamp: Date.now() });
        break;
        
      case 'processCSV':
        try {
          console.log('Processing CSV data...', request.data.length, 'records');
          transactionData = request.data;
          isDataLoaded = true;
          
          // Perform global calculation and cache results
          globalCalculationCache = calculateAllLongTermData(transactionData);
          
          // Save both data and cache to storage
          await saveData();
          await saveCacheToStorage(globalCalculationCache);
          
          console.log('✅ CSV data processed and global calculation completed');
          sendSuccess({ message: `CSV data processed successfully - ${request.data.length} records` });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error processing CSV');
        }
        break;

      case 'getSymbolData':
        if (!isDataLoaded || !globalCalculationCache) {
          sendError('No transaction data loaded. Please upload CSV first.');
          return;
        }
        
        try {
          const symbol = request.symbol?.toUpperCase();
          if (!symbol) {
            sendError('Symbol is required');
            return;
          }

          // Get data from global calculation cache
          const longTermData = globalCalculationCache.get(symbol);
          
          if (!longTermData) {
            sendError(`No data found for symbol: ${symbol}`);
            return;
          }

          console.log(`📊 Data for ${symbol}:`, longTermData);
          sendSuccess({ data: longTermData });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error getting symbol data');
        }
        break;

      case 'getAllSymbols':
        if (!isDataLoaded || !globalCalculationCache) {
          sendError('No transaction data loaded. Please upload CSV first.');
          return;
        }
        
        try {
          // Get symbols from global calculation cache
          const symbols = Array.from(globalCalculationCache.keys());
          
          console.log('📋 Available symbols:', symbols);
          sendSuccess({ symbols });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error getting symbols');
        }
        break;

      case 'checkDataLoaded':
        sendSuccess({ isDataLoaded });
        break;

      case 'clearData':
        try {
          transactionData = [];
          isDataLoaded = false;
          globalCalculationCache = null;
          await chrome.storage.local.remove(['transactionData', 'isDataLoaded', 'globalCalculationCache']);
          console.log('🗑️ Data and cache cleared successfully');
          sendSuccess({ message: 'Data cleared successfully' });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error clearing data');
        }
        break;

      default:
        sendError(`Unknown action: ${request.action}`);
    }
    } catch (error) {
      sendError(error instanceof Error ? error.message : 'Unknown error in background script');
    }

    return true; // Keep message channel open for async responses
  });
});
