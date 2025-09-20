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

// Long-term calculation logic
function calculateLongTermData(symbol: string, transactions: TransactionRow[]): LongTermData {
  const LONG_TERM_DAYS = 365;
  const lots = new Map<string, Lot[]>();
  const currentPrices = new Map<string, number>();
  let soldLongTerm = 0;

  console.log(`🔍 Calculating long-term data for ${symbol} with ${transactions.length} transactions`);

  // Process transactions
  for (const tx of transactions) {
    const txSymbol = tx.Instrument?.toUpperCase();
    if (!txSymbol) continue;

    const qty = parseQty(tx.Quantity);
    const price = parsePrice(tx.Price);
    const txType = tx["Trans Code"]?.toLowerCase();

    console.log(`📝 Processing ${txType}: ${qty} shares at $${price} for ${txSymbol}`);

    if (txType === "buy" && qty > 0) {
      if (!lots.has(txSymbol)) lots.set(txSymbol, []);
      lots.get(txSymbol)!.push({
        qty,
        buyDateISO: isoFromMMDDYYYY(tx["Activity Date"]),
        price
      });
      if (price > 0) currentPrices.set(txSymbol, price);
      console.log(`✅ Added buy lot: ${qty} shares at $${price} on ${isoFromMMDDYYYY(tx["Activity Date"])}`);
    } else if (txType === "sell" && qty > 0) {
      if (!lots.has(txSymbol)) continue;
      
      let remainingQty = qty;
      const symbolLots = lots.get(txSymbol)!;
      
      console.log(`🔄 Processing sell: ${qty} shares, available lots:`, symbolLots.map(lot => `${lot.qty}@$${lot.price}`));
      
      // FIFO processing
      for (let i = 0; i < symbolLots.length && remainingQty > 0; i++) {
        const lot = symbolLots[i];
        if (lot.qty <= 0) continue;
        
        const sellQty = Math.min(remainingQty, lot.qty);
        const sellDate = isoFromMMDDYYYY(tx["Activity Date"]);
        const buyDate = lot.buyDateISO;
        
        // Check if this is long-term
        const daysDiff = new Date(sellDate).getTime() - new Date(buyDate).getTime();
        const days = Math.floor(daysDiff / (1000 * 60 * 60 * 24));
        
        console.log(`📅 Sell: ${sellDate}, Buy: ${buyDate}, Days: ${days}, Long-term: ${days >= LONG_TERM_DAYS}`);
        
        if (days >= LONG_TERM_DAYS) {
          soldLongTerm += sellQty * price;
          console.log(`💰 Added to sold long-term: ${sellQty} * $${price} = $${sellQty * price}`);
        }
        
        lot.qty -= sellQty;
        remainingQty -= sellQty;
      }
      
      if (price > 0) currentPrices.set(txSymbol, price);
    }
  }

  // Calculate sellable long-term for the requested symbol
  const symbolLots = lots.get(symbol) || [];
  const currentPrice = currentPrices.get(symbol) || 0;
  const totalShares = symbolLots.reduce((sum, lot) => sum + lot.qty, 0);
  
  console.log(`📊 Final calculation for ${symbol}:`);
  console.log(`  - Symbol lots:`, symbolLots);
  console.log(`  - Current price: $${currentPrice}`);
  console.log(`  - Total shares: ${totalShares}`);
  
  let longTermShares = 0;
  let sellableLongTerm = 0;
  const today = new Date();
  
  for (const lot of symbolLots) {
    if (lot.qty > 0) {
      const buyDate = new Date(lot.buyDateISO);
      const daysDiff = today.getTime() - buyDate.getTime();
      const days = Math.floor(daysDiff / (1000 * 60 * 60 * 24));
      
      console.log(`  - Lot: ${lot.qty} shares bought ${lot.buyDateISO} (${days} days ago) - Long-term: ${days >= LONG_TERM_DAYS}`);
      
      if (days >= LONG_TERM_DAYS) {
        longTermShares += lot.qty;
        sellableLongTerm += lot.qty * currentPrice;
      }
    }
  }

  const result = {
    soldLongTerm: Math.round((soldLongTerm + Number.EPSILON) * 100) / 100,
    sellableLongTerm: Math.round((sellableLongTerm + Number.EPSILON) * 100) / 100,
    currentPrice: Math.round((currentPrice + Number.EPSILON) * 100) / 100,
    totalShares: Math.round((totalShares + Number.EPSILON) * 10000) / 10000,
    longTermShares: Math.round((longTermShares + Number.EPSILON) * 10000) / 10000
  };

  console.log(`🎯 Final result for ${symbol}:`, result);
  return result;
}

export default defineBackground(() => {
  console.log('🚀 Robinhood Long-Term Calculator background script loaded', { id: chrome.runtime.id });
  
  // Simple in-memory storage
  let transactionData: TransactionRow[] = [];
  let isDataLoaded = false;

  // Listen for messages from content scripts and popup
  chrome.runtime.onMessage.addListener((request: any, sender: any, sendResponse: any) => {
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
          console.log('✅ CSV data processed successfully');
          sendSuccess({ message: `CSV data processed successfully - ${request.data.length} records` });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error processing CSV');
        }
        break;

      case 'getSymbolData':
        if (!isDataLoaded) {
          sendError('No transaction data loaded. Please upload CSV first.');
          return;
        }
        
        try {
          const symbol = request.symbol?.toUpperCase();
          if (!symbol) {
            sendError('Symbol is required');
            return;
          }

          // Filter transactions for this symbol
          const symbolTransactions = transactionData.filter(t => 
            t.Instrument && t.Instrument.toUpperCase() === symbol
          );
          
          if (symbolTransactions.length === 0) {
            sendError(`No data found for symbol: ${symbol}`);
            return;
          }

          // Calculate real long-term data
          const longTermData = calculateLongTermData(symbol, symbolTransactions);

          console.log(`📊 Data for ${symbol}:`, longTermData);
          sendSuccess({ data: longTermData });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error getting symbol data');
        }
        break;

      case 'getAllSymbols':
        if (!isDataLoaded) {
          sendError('No transaction data loaded. Please upload CSV first.');
          return;
        }
        
        try {
          // Extract unique symbols from transaction data
          const symbols = [...new Set(
            transactionData
              .map(t => t.Instrument)
              .filter(instrument => instrument && instrument.trim())
              .map(instrument => instrument.toUpperCase())
          )];
          
          console.log('📋 Available symbols:', symbols);
          sendSuccess({ symbols });
        } catch (error) {
          sendError(error instanceof Error ? error.message : 'Unknown error getting symbols');
        }
        break;

      case 'checkDataLoaded':
        sendSuccess({ isDataLoaded });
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
