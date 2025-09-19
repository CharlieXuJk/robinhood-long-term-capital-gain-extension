import { defineContentScript } from 'wxt/utils/define-content-script';

declare const chrome: any;

// Content script for Robinhood stock pages
// Detects stock symbols and displays long-term capital gains information

type LongTermData = {
  soldLongTerm: number;
  sellableLongTerm: number;
  currentPrice: number;
  totalShares: number;
  longTermShares: number;
};

// Extract stock symbol from Robinhood URL or page
function extractStockSymbol(): string | null {
  // Try to extract from URL first (e.g., /stocks/AAPL)
  const urlMatch = window.location.pathname.match(/\/stocks\/([A-Z]+)/i);
  if (urlMatch) {
    return urlMatch[1].toUpperCase();
  }

  // Try to find symbol in page title or other elements
  const titleElement = document.querySelector('h1, [data-testid*="symbol"], [data-testid*="ticker"]');
  if (titleElement) {
    const text = titleElement.textContent || '';
    const symbolMatch = text.match(/\b([A-Z]{1,5})\b/);
    if (symbolMatch) {
      return symbolMatch[1].toUpperCase();
    }
  }

  return null;
}

// Create and inject the long-term info widget
function createLongTermWidget(data: LongTermData, symbol: string): HTMLElement {
  const widget = document.createElement('div');
  widget.id = 'rh-longterm-widget';
  widget.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    width: 300px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: white;
    padding: 20px;
    border-radius: 12px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.3);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 14px;
    z-index: 10000;
    backdrop-filter: blur(10px);
    border: 1px solid rgba(255,255,255,0.2);
  `;

  const formatCurrency = (amount: number) => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  widget.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
      <h3 style="margin: 0; font-size: 18px; font-weight: 600;">📈 ${symbol}</h3>
      <button id="rh-widget-close" style="background: none; border: none; color: white; font-size: 20px; cursor: pointer; padding: 0; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center;">×</button>
    </div>
    
    <div style="margin-bottom: 12px;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
        <span style="opacity: 0.9;">Current Price:</span>
        <span style="font-weight: 600;">${formatCurrency(data.currentPrice)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
        <span style="opacity: 0.9;">Total Shares:</span>
        <span style="font-weight: 600;">${data.totalShares.toFixed(4)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
        <span style="opacity: 0.9;">Long-term Shares:</span>
        <span style="font-weight: 600;">${data.longTermShares.toFixed(4)}</span>
      </div>
    </div>

    <div style="border-top: 1px solid rgba(255,255,255,0.2); padding-top: 12px;">
      <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
        <span style="opacity: 0.9;">Sold (Long-term):</span>
        <span style="font-weight: 600; color: #4ade80;">${formatCurrency(data.soldLongTerm)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
        <span style="opacity: 0.9;">Sellable (Long-term):</span>
        <span style="font-weight: 600; color: #fbbf24;">${formatCurrency(data.sellableLongTerm)}</span>
      </div>
    </div>

    <div style="background: rgba(255,255,255,0.1); padding: 8px; border-radius: 6px; font-size: 12px; text-align: center; opacity: 0.8;">
      💡 Tax-optimized selling amount
    </div>
  `;

  // Add close button functionality
  const closeBtn = widget.querySelector('#rh-widget-close') as HTMLElement;
  closeBtn.addEventListener('click', () => {
    widget.remove();
  });

  return widget;
}

// Check if widget already exists
function widgetExists(): boolean {
  return document.getElementById('rh-longterm-widget') !== null;
}

// Main function to show long-term data for current stock
async function showLongTermData(symbol: string): Promise<void> {
  if (widgetExists()) {
    return; // Widget already showing
  }

  try {
    console.log(`🔍 Fetching long-term data for ${symbol}...`);
    
    const response = await chrome.runtime.sendMessage({
      action: 'getSymbolData',
      symbol: symbol
    }) as any;

    if (response.success && response.data) {
      console.log(`✅ Long-term data for ${symbol}:`, response.data);
      
      const widget = createLongTermWidget(response.data, symbol);
      document.body.appendChild(widget);
      
      // Auto-remove after 30 seconds
      setTimeout(() => {
        if (widgetExists()) {
          document.getElementById('rh-longterm-widget')?.remove();
        }
      }, 30000);
      
    } else {
      console.log(`ℹ️ No data available for ${symbol}:`, response.error);
    }
  } catch (error) {
    console.error('❌ Error fetching long-term data:', error);
  }
}

// Check if we're on a stock page and show data
async function checkAndShowData(): Promise<void> {
  const symbol = extractStockSymbol();
  if (symbol) {
    console.log(`📊 Detected stock symbol: ${symbol}`);
    await showLongTermData(symbol);
  }
}

// Listen for messages from background
chrome.runtime.onMessage.addListener((request: any, sender: any, sendResponse: any) => {
  if (request.action === 'showLongTermData') {
    checkAndShowData();
    sendResponse({ success: true });
  }
});

export default defineContentScript({
  matches: ['https://robinhood.com/*', 'https://*.robinhood.com/*'],
  main() {
    console.log("🚀 Robinhood Long-Term Calculator content script loaded");
    
    // Check for stock page on load
    setTimeout(checkAndShowData, 2000);
    
    // Also check when URL changes (for SPA navigation)
    let lastUrl = location.href;
    new MutationObserver(() => {
      const url = location.href;
      if (url !== lastUrl) {
        lastUrl = url;
        setTimeout(checkAndShowData, 1000);
      }
    }).observe(document, { subtree: true, childList: true });
  }
});