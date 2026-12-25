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
    from pydoll.browser.tab import Tab
    from pydoll.constants import Key, ScrollPosition
    from pydoll.exceptions import ElementNotFound, PageLoadTimeout, NetworkError
except ImportError as e:
    print(f"Error importing pydoll: {e}")
    print("Make sure pydoll-python==2.27.0 is installed")
    sys.exit(1)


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
    print(f"Starting Cloudflare bypass for: {url}")
    
    # Configure browser options
    options = ChromiumOptions()
    
    # Use system Chromium (already installed in Docker image)
    options.binary_location = '/usr/bin/chromium-browser'
    
    # Add --no-sandbox flag for Docker compatibility if requested
    if no_sandbox:
        options.add_argument('--no-sandbox')
        options.add_argument('--disable-dev-shm-usage')  # Also recommended for Docker
        print("Using --no-sandbox flag for Docker compatibility")
    
    # Configure for stealth mode
    options.headless = True  # Can be False for debugging
    options.start_timeout = 30  # seconds
    
    # Browser fingerprinting preferences
    options.browser_preferences = {
        "webrtc.ip_handling_policy": "disable_non_proxied_udp",
        "webrtc.multiple_routes_enabled": False,
        "webrtc.nonproxied_udp_enabled": False,
    }
    
    # Enable WebRTC leak protection
    options.webrtc_leak_protection = True
    
    browser = None
    try:
        # Launch browser
        browser = Chrome(options)
        print("Browser launched")
        
        # Create new tab
        tab = await browser.new_tab()
        print("Tab created")
        
        # Enable Cloudflare auto-solve if available
        try:
            if hasattr(tab, 'enable_auto_solve_cloudflare_captcha'):
                await tab.enable_auto_solve_cloudflare_captcha()
                print("Cloudflare auto-solve enabled")
        except Exception as e:
            print(f"Note: Cloudflare auto-solve not available: {e}")
        
        # Navigate to URL with Cloudflare bypass
        print(f"Navigating to {url}...")
        try:
            # Try to use expect_and_bypass_cloudflare_captcha if available
            if hasattr(tab, 'expect_and_bypass_cloudflare_captcha'):
                async with tab.expect_and_bypass_cloudflare_captcha():
                    await tab.go_to(url, timeout=timeout)
                print("Cloudflare challenge bypassed using built-in method")
            else:
                # Fallback: regular navigation
                await tab.go_to(url, timeout=timeout)
                print("Navigated without explicit Cloudflare bypass")
        except PageLoadTimeout:
            print(f"Page load timeout after {timeout}ms")
            return {
                'success': False,
                'error': 'page_load_timeout',
                'html': None,
                'cookies': {},
                'final_url': url
            }
        
        # Wait a bit for page to fully load
        await asyncio.sleep(2)
        
        # Get page HTML
        html = await tab.page_source()
        final_url = await tab.current_url()
        
        # Get cookies
        cookies = await tab.cookies()
        cookie_dict = {c['name']: c['value'] for c in cookies}
        
        print(f"Successfully loaded page. Final URL: {final_url}")
        print(f"Got {len(cookie_dict)} cookies")
        print(f"HTML size: {len(html)} characters")
        
        return {
            'success': True,
            'html': html,
            'cookies': cookie_dict,
            'final_url': final_url,
            'error': None
        }
        
    except Exception as e:
        print(f"Error during Cloudflare bypass: {e}")
        return {
            'success': False,
            'error': str(e),
            'html': None,
            'cookies': {},
            'final_url': url
        }
    finally:
        if browser:
            try:
                await browser.close()
                print("Browser closed")
            except Exception as e:
                print(f"Error closing browser: {e}")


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
        print("Usage:")
        print("  python3 filman_bypass.py <url>")
        print("  python3 filman_bypass.py search <query>")
        print("\nExamples:")
        print("  python3 filman_bypass.py https://filman.cc/")
        print("  python3 filman_bypass.py search \"Avengers Endgame\"")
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
        print(f"\nHTML saved to /tmp/filman_bypass_output.html")


if __name__ == "__main__":
    # Run async main
    asyncio.run(main())