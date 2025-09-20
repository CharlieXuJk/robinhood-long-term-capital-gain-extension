import { useState, useEffect, useRef } from 'react';
import './App.css';

declare const chrome: any;

interface LongTermData {
  soldLongTerm: number;
  sellableLongTerm: number;
  currentPrice: number;
  totalShares: number;
  longTermShares: number;
}

function App() {
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('');
  const [symbolData, setSymbolData] = useState<LongTermData | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    checkDataStatus();
  }, []);

  const checkDataStatus = async () => {
    try {
      // Check if extension is properly loaded
      if (!chrome.runtime?.id) {
        setError('Extension not properly loaded. Please reload the extension.');
        return;
      }

      console.log('Chrome runtime ID:', chrome.runtime.id);
      console.log('Chrome runtime available:', !!chrome.runtime);
      console.log('Chrome runtime sendMessage available:', !!chrome.runtime.sendMessage);

      // First test if background script is responding
      console.log('Testing background script connection...');
      
      // Add a timeout to prevent hanging
      const pingPromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Ping timeout after 5 seconds'));
        }, 5000);
        
        chrome.runtime.sendMessage({ action: 'ping' }, (response) => {
          clearTimeout(timeout);
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      });

      const pingResponse = await pingPromise as any;
      if (!pingResponse || !pingResponse.success) {
        setError('Background script not responding. Please reload the extension.');
        return;
      }
      console.log('Background script is responding:', pingResponse);

      const response = await chrome.runtime.sendMessage({ action: 'checkDataLoaded' }) as any;
      if (response && response.isDataLoaded !== undefined) {
        setIsDataLoaded(response.isDataLoaded);
        if (response.isDataLoaded) {
          loadSymbols();
        }
      } else {
        console.log('No response from background script, data not loaded');
      }
    } catch (error) {
      console.error('Error checking data status:', error);
      setError(`Failed to connect to background script: ${error instanceof Error ? error.message : 'Unknown error'}. Please reload the extension.`);
    }
  };

  const loadSymbols = async () => {
    try {
      const response = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Load symbols timeout after 5 seconds'));
        }, 5000);
        
        chrome.runtime.sendMessage({ action: 'getAllSymbols' }, (response) => {
          clearTimeout(timeout);
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      }) as any;
      
      if (response && response.success) {
        setSymbols(response.symbols);
      } else {
        console.log('Failed to load symbols:', response?.error);
      }
    } catch (error) {
      console.error('Error loading symbols:', error);
      setError('Failed to load symbols. Please try again.');
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const text = await file.text();
      const lines = text.split('\n');
      
      // Advanced CSV parser that handles multi-line quoted fields
      const parseCSV = (csvText: string): string[][] => {
        const result = [];
        let current = '';
        let inQuotes = false;
        let currentRow = [];
        
        for (let i = 0; i < csvText.length; i++) {
          const char = csvText[i];
          const nextChar = csvText[i + 1];
          
          if (char === '"') {
            inQuotes = !inQuotes;
          } else if (char === ',' && !inQuotes) {
            currentRow.push(current.trim());
            current = '';
          } else if ((char === '\n' || char === '\r') && !inQuotes) {
            if (currentRow.length > 0 || current.trim()) {
              currentRow.push(current.trim());
              if (currentRow.length >= 9) { // Ensure we have all required fields
                result.push(currentRow);
              }
              currentRow = [];
              current = '';
            }
          } else {
            current += char;
          }
        }
        
        // Handle the last row
        if (currentRow.length > 0 || current.trim()) {
          currentRow.push(current.trim());
          if (currentRow.length >= 9) {
            result.push(currentRow);
          }
        }
        
        return result;
      };
      
      // Parse CSV data
      const allRows = parseCSV(text);
      console.log(`📊 Parsed ${allRows.length} total rows from CSV`);
      
      const records = allRows.slice(1) // Skip header
        .map(row => ({
          "Activity Date": row[0] || "",
          "Process Date": row[1] || "",
          "Settle Date": row[2] || "",
          "Instrument": row[3] || "",
          "Description": row[4] || "",
          "Trans Code": row[5] || "",
          "Quantity": row[6] || "",
          "Price": row[7] || "",
          "Amount": row[8] || ""
        }));
      
      console.log(`📊 Processed ${records.length} transaction records`);
      console.log(`📊 Sample record:`, records[0]);
      
      // Show unique transaction codes
      const uniqueCodes = [...new Set(records.map(r => r["Trans Code"]))];
      console.log(`📊 Unique transaction codes:`, uniqueCodes);

      const response = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('CSV processing timeout after 10 seconds'));
        }, 10000);
        
        chrome.runtime.sendMessage({
          action: 'processCSV',
          data: records
        }, (response) => {
          clearTimeout(timeout);
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      }) as any;

      if (response && response.success) {
        setIsDataLoaded(true);
        setSuccess(`✅ Successfully processed ${records.length} transactions!`);
        loadSymbols();
      } else {
        setError(`❌ Error: ${response?.error || 'Unknown error processing CSV'}`);
      }
    } catch (error) {
      setError(`❌ Error reading file: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSymbolSelect = async (symbol: string) => {
    setSelectedSymbol(symbol);
    setSymbolData(null);
    setError(null);

    try {
      const response = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Symbol data timeout after 5 seconds'));
        }, 5000);
        
        chrome.runtime.sendMessage({
          action: 'getSymbolData',
          symbol: symbol
        }, (response) => {
          clearTimeout(timeout);
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      }) as any;

      if (response && response.success) {
        setSymbolData(response.data);
      } else {
        setError(`No data found for ${symbol}: ${response?.error || 'Unknown error'}`);
      }
    } catch (error) {
      setError(`Error fetching data for ${symbol}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  };

  const formatCurrency = (amount: number) => 
    `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="app">
      <h2>📈 Robinhood Long-Term Calculator</h2>
      
      {!isDataLoaded ? (
        <div className="upload-section">
          <h3>📁 Upload Transaction CSV</h3>
          <p>Upload your Robinhood transaction history CSV file to get started.</p>
          
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={handleFileUpload}
            style={{ display: 'none' }}
          />
          
          <button 
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoading}
            className="upload-button"
          >
            {isLoading ? '🔄 Processing...' : '📤 Upload CSV File'}
          </button>
        </div>
      ) : (
        <div className="data-section">
          <h3>📊 Long-Term Capital Gains Data</h3>
          <p>Select a stock symbol to view your long-term selling opportunities.</p>
          
          <div className="symbol-selector">
            <select 
              value={selectedSymbol} 
              onChange={(e) => handleSymbolSelect(e.target.value)}
              className="symbol-select"
            >
              <option value="">Select a symbol...</option>
              {symbols.map(symbol => (
                <option key={symbol} value={symbol}>{symbol}</option>
              ))}
            </select>
          </div>

          {symbolData && (
            <div className="symbol-data">
              <h4>📈 {selectedSymbol} Analysis</h4>
              <div className="data-grid">
                <div className="data-item">
                  <span className="label">Current Price:</span>
                  <span className="value">{formatCurrency(symbolData.currentPrice)}</span>
                </div>
                <div className="data-item">
                  <span className="label">Total Shares:</span>
                  <span className="value">{symbolData.totalShares.toFixed(4)}</span>
                </div>
                <div className="data-item">
                  <span className="label">Long-term Shares:</span>
                  <span className="value">{symbolData.longTermShares.toFixed(4)}</span>
                </div>
                <div className="data-item highlight">
                  <span className="label">Sold (Long-term):</span>
                  <span className="value sold">{formatCurrency(symbolData.soldLongTerm)}</span>
                </div>
                <div className="data-item highlight">
                  <span className="label">Sellable (Long-term):</span>
                  <span className="value sellable">{formatCurrency(symbolData.sellableLongTerm)}</span>
                </div>
              </div>
              
              <div className="info-box">
                💡 The "Sellable" amount shows how much you can sell while staying in the favorable long-term capital gains tax bracket.
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="error-message">
          {error}
        </div>
      )}

      {success && (
        <div className="success-message">
          {success}
        </div>
      )}

      <div className="footer">
        <p>💡 Navigate to any Robinhood stock page to see this data automatically!</p>
      </div>
    </div>
  );
}

export default App;
