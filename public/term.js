/* Shared scroll progress and section reveal for Material Design 3 Light subpages. */
(() => {
  const bar = document.createElement("div");
  bar.className = "fx-progress";
  bar.setAttribute("aria-hidden", "true");
  document.body.appendChild(bar);
  const prog = () => {
    const h = document.documentElement;
    bar.style.width = (h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight) * 100) + "%";
  };
  addEventListener("scroll", prog, { passive: true });
  prog();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      const el = e.target;
      el.classList.add("in");
      io.unobserve(el);
      setTimeout(() => { el.classList.remove("fx-rv", "in"); el.style.transitionDelay = ""; }, 700);
    }), { rootMargin: "0px 0px -6% 0px" });
    document.querySelectorAll("main .card, main .logo-card, main .map, main .steps li, main .sw button, main .sch, main .tabs, main .report").forEach((el, i) => {
      if (el.getBoundingClientRect().top < innerHeight) return;
      el.classList.add("fx-rv");
      el.style.transitionDelay = (i % 4) * 55 + "ms";
      io.observe(el);
    });
  }
})();
