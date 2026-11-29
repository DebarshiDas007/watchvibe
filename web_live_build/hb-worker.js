// Keeps the live connection (game rooms, Watch together) alive while the tab is in the background.
// Browsers slow down timers on hidden tabs; a timer inside a worker is not slowed, so the heartbeat keeps its pace.
addEventListener('message', (e) => {
  if (e.data && e.data.event === 'start') setInterval(() => postMessage({ event: 'keepAlive' }), e.data.interval);
});
