#!/bin/sh
set -e

# Start Xvfb for headless display support if not already running
if [ -z "$DISPLAY" ] && command -v Xvfb >/dev/null 2>&1; then
    echo "Starting Xvfb for headless display support..."
    # Create directory for X authority file
    mkdir -p /tmp/.X11-unix
    chmod 1777 /tmp/.X11-unix
    
    # Start Xvfb as background process and track PID
    Xvfb :99 -screen 0 1920x1080x24 -ac +extension GLX +render -noreset &
    XVFB_PID=$!
    
    # Set display environment variable
    export DISPLAY=:99
    
    # Wait for Xvfb to be ready
    sleep 2
    
    # Store PID for cleanup (if we were running as PID 1, but we're not)
    trap "kill $XVFB_PID 2>/dev/null || true" EXIT
fi

# Fix ownership and permissions of mounted volumes/paths if present
for p in /app/utils/user-config.json /app/data /app/utils; do
  if [ -e "$p" ]; then
    chown -R app:app "$p" 2>/dev/null || true
    chmod -R u+rwX "$p" 2>/dev/null || true
  fi
done

# Step down from root to app user if running as root
if [ "$(id -u)" = '0' ]; then
  exec su-exec app "$@"
fi

exec "$@"
