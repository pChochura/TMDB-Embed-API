// Stands in for the Java worker: the video id decides the answer.
const lines = require('node:readline').createInterface({ input: process.stdin });
lines.on('line', line => {
  const { id, videoId } = JSON.parse(line);
  if (videoId === 'crash') process.exit(1);
  if (videoId === 'hang') return;
  const answer = videoId === 'missing'
    ? { id, error: 'VIDEO_UNAVAILABLE', message: 'gone' }
    : { id, result: { title: videoId, request: id, pid: process.pid } };
  setTimeout(() => console.log(JSON.stringify(answer)), videoId === 'slow' ? 100 : 0);
});
