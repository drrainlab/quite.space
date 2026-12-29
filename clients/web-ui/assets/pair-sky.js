// A visual companion to the six digits. Same 320 x 144 grid as PairSky.kt.
function showPairSky(canvas, digits) {
  if (canvas.dataset.digits === digits) return;
  canvas.dataset.digits = digits;
  canvas.hidden = !/^\d{6}$/.test(digits);
  canvas.style.display = canvas.hidden ? 'none' : 'block';
  if (canvas.hidden) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(320*dpr);
  canvas.height = Math.round(144*dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr,dpr);
  const points = Array.from(digits, (d,i) => [25 + 54*i, 27 + 10*((+d + i*(3 + +digits[0])) % 10)]);
  for (const i of [1,4]) {
    const [x,y] = points[i];
    points.push([x + (i === 1 ? 24 : -24), y + (y < 72 ? 44 : -44)]);
  }
  const lines = [[0,1],[1,2],[2,3],[3,4],[4,5],[1,6],[4,7]];
  const start = performance.now();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function paint(now) {
    if (canvas.dataset.digits !== digits || !canvas.isConnected) return;
    const t = still ? 1 : Math.min(1, (now - start) / 900);
    c.clearRect(0,0,320,144);
    c.strokeStyle = '#91bcd5';
    c.lineWidth = 1.2;
    lines.forEach(([a,b],i) => {
      const [x,y] = points[a], [u,v] = points[b];
      const p = Math.min(1, Math.max(0, t * 8 - i));
      c.globalAlpha = .67;
      c.beginPath(); c.moveTo(x,y); c.lineTo(x+(u-x)*p,y+(v-y)*p); c.stroke();
    });
    points.forEach(([x,y],i) => {
      const fade = Math.min(1, Math.max(0, t*9-i));
      const color = i === 0 || i === 5 ? '#ffdd94' : '#cbefff';
      for (const [radius,alpha] of [[13,.06],[8,.12],[3.6,1]]) {
        c.fillStyle = color;
        c.globalAlpha = alpha*fade;
        c.beginPath(); c.arc(x,y,i >= 6 ? radius*.62 : radius,0,Math.PI*2); c.fill();
      }
    });
    if (t < 1) requestAnimationFrame(paint);
  }
  paint(start);
}
