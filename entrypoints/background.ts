declare const chrome: any;

export default defineBackground(() => {
  console.log('🚀 Robinhood Long-Term Calculator background script loaded', { id: chrome.runtime.id });
  
  // Simple in-memory storage
  let transactionData: any[] = [];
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

          // Simple data filtering for now
          const symbolTransactions = transactionData.filter(t => 
            t.Instrument && t.Instrument.toUpperCase() === symbol
          );
          
          if (symbolTransactions.length === 0) {
            sendError(`No data found for symbol: ${symbol}`);
            return;
          }

          const mockData = {
            soldLongTerm: 0,
            sellableLongTerm: 1000, // Mock value for now
            currentPrice: 100, // Mock value
            totalShares: 10, // Mock value
            longTermShares: 5 // Mock value
          };

          console.log(`📊 Data for ${symbol}:`, mockData);
          sendSuccess({ data: mockData });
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
