#!/usr/bin/env python3
"""
Cloudflare bypass for filman.cc using pydoll
This script bypasses Cloudflare/Turnstile protection on filman.cc
and returns the HTML content that can be parsed by the existing Filman scraper.
"""

import asyncio
import sys
import os
import json
from typing import Optional, Dict, Any
from urllib.parse import urlparse

# Import pydoll
try:
    from pydoll.browser import Chrome
    from pydoll.browser.options import ChromiumOptions
    from pydoll.logger import setup_logger
except ImportError as e:
    print(f"Error importing pydoll: {e}", file=sys.stderr)
    print("Make sure pydoll is installed", file=sys.stderr)
    sys.exit(1)

# Setup logging to stderr
setup_logger(level='INFO')


async def bypass_filman_cloudflare(url: str, timeout: int = 30000, no_sandbox: bool = True) -> Dict[str, Any]:
    """
    Bypass Cloudflare protection on filman.cc and return page HTML and cookies.
    
    Args:
        url: The filman.cc URL to access
        timeout: Maximum time in milliseconds to wait for page load
        no_sandbox: Use --no-sandbox flag (recommended for Docker)
        
    Returns:
        Dict with 'html', 'cookies', 'final_url', and 'success' status
    """
    print(f"Starting Cloudflare bypass for: {url}", file=sys.stderr)
    
    # Configure browser options
    options = ChromiumOptions()
    
    # Use system Chromium (already installed in Docker image)
    options.binary_location = '/usr/bin/chromium-browser'
    
    # Add --no-sandbox flag for Docker compatibility if requested
    if no_sandbox:
        options.add_argument('--no-sandbox')
        options.add_argument('--disable-dev-shm-usage')  # Also recommended for Docker
        print("Using --no-sandbox flag for Docker compatibility", file=sys.stderr)
    
    # Configure for stealth mode
    options.headless = True  # Can be False for debugging
    options.start_timeout = 30  # seconds
    
    browser = None
    tab = None
    try:
        # Launch browser
        print("Creating browser instance...", file=sys.stderr)
        browser = Chrome(options)
        print("Browser created", file=sys.stderr)
        
        # Create new tab
        tab = await browser.create_new_tab()
        print("Tab created", file=sys.stderr)
        
        # Navigate to URL
        print(f"Navigating to {url}...", file=sys.stderr)
        await tab.go_to(url, timeout=timeout)
        print("Navigation complete", file=sys.stderr)
        
        # Wait a bit for page to fully load
        await asyncio.sleep(3)
        
        # Get page HTML
        html = await tab.get_page_source()
        final_url = await tab.get_current_url()
        
        # Get cookies
        cookies = await tab.get_cookies()
        cookie_dict = {c['name']: c['value'] for c in cookies}
        
        print(f"Successfully loaded page. Final URL: {final_url}", file=sys.stderr)
        print(f"Got {len(cookie_dict)} cookies", file=sys.stderr)
        print(f"HTML size: {len(html)} characters", file=sys.stderr)
        
        return {
            'success': True,
            'html': html,
            'cookies': cookie_dict,
            'final_url': final_url,
            'error': None
        }
        
    except Exception as e:
        print(f"Error during Cloudflare bypass: {e}", file=sys.stderr)
        import traceback
        traceback.print_exc(file=sys.stderr)
        return {
            'success': False,
            'error': str(e),
            'html': None,
            'cookies': {},
            'final_url': url
        }
    finally:
        if tab:
            try:
                await tab.close()
                print("Tab closed", file=sys.stderr)
            except Exception as e:
                print(f"Error closing tab: {e}", file=sys.stderr)
        if browser:
            try:
                await browser.quit()
                print("Browser quit", file=sys.stderr)
            except Exception as e:
                print(f"Error quitting browser: {e}", file=sys.stderr)


async def scrape_filman_search(query: str) -> Dict[str, Any]:
    """
    Search filman.cc with Cloudflare bypass.
    
    Args:
        query: Search query
        
    Returns:
        Dict with search results HTML
    """
    search_url = f"https://filman.cc/item?q={query}"
    return await bypass_filman_cloudflare(search_url)


async def main():
    """Main entry point for command-line usage."""
    if len(sys.argv) < 2:
        print("Usage:", file=sys.stderr)
        print("  python3 filman_bypass.py <url>", file=sys.stderr)
        print("  python3 filman_bypass.py search <query>", file=sys.stderr)
        print("\nExamples:", file=sys.stderr)
        print("  python3 filman_bypass.py https://filman.cc/", file=sys.stderr)
        print("  python3 filman_bypass.py search \"Avengers Endgame\"", file=sys.stderr)
        sys.exit(1)
    
    command = sys.argv[1]
    
    if command == "search" and len(sys.argv) >= 3:
        query = " ".join(sys.argv[2:])
        result = await scrape_filman_search(query)
    elif command.startswith("http"):
        url = command
        result = await bypass_filman_cloudflare(url)
    else:
        # Assume it's a URL
        url = command
        result = await bypass_filman_cloudflare(url)
    
    # Output result as JSON
    print(json.dumps(result, indent=2, ensure_ascii=False))
    
    # Also save HTML to file for debugging
    if result.get('success') and result.get('html'):
        with open('/tmp/filman_bypass_output.html', 'w', encoding='utf-8') as f:
            f.write(result['html'])
        print(f"\nHTML saved to /tmp/filman_bypass_output.html", file=sys.stderr)


if __name__ == "__main__":
    # Run async main
    asyncio.run(main())