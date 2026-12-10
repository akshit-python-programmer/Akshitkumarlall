/* x-resume — run the résumé sheet through the "scanner" once it is on screen,
   and again whenever it is hovered or focused. Boxes stay up after the first pass.
   Reduced motion / no IntersectionObserver: boxes are shown by CSS, nothing animates. */
(function () {
  var stack = document.querySelector('.x-rs-stack');
  if (!stack) return;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) { stack.classList.add('is-scanned'); return; }

  var busy = false;
  function scan() {
    if (busy) return;
    busy = true;
    stack.classList.remove('is-scanning');
    void stack.offsetWidth;                       /* restart the sweep animation */
    stack.classList.add('is-scanning', 'is-scanned');
    setTimeout(function () { busy = false; }, 2300);
  }

  var io = new IntersectionObserver(function (entries) {
    if (entries.some(function (e) { return e.isIntersecting; })) { io.disconnect(); setTimeout(scan, 250); }
  }, { threshold: 0.45 });
  io.observe(stack);
  stack.addEventListener('pointerenter', scan);
  stack.addEventListener('focus', scan);
})();
