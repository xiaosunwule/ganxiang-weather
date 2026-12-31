/* 网页导航栏 改写自 HyperUI（MIT，© Mark Mead，https://github.com/markmead/hyperui）的 headers/1.html：左标徽、中导航项、右主按钮与菜单图标排布；加滑动选中条、弹性过渡与快捷抽屉。 */
(() => {
  'use strict';

  const header = document.getElementById('siteHeader');
  const tabs = header ? header.querySelector('.gx-nav-tabs') : null;
  const links = tabs ? Array.from(tabs.querySelectorAll('[data-gx-tab]')) : [];
  const indicator = tabs ? tabs.querySelector('.gx-nav-indicator') : null;
  const toggle = document.getElementById('gxMenuToggle');
  const menu = document.getElementById('gxQuickMenu');
  const scrim = document.getElementById('gxMenuScrim');
  if (!header || !tabs || !indicator || !links.length || !toggle || !menu || !scrim) return;

  const sectionIds = ['understand', 'ask', 'signals', 'cities', 'sources'];
  const sections = sectionIds.map((id) => document.getElementById(id)).filter(Boolean);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  menu.toggleAttribute('inert', true);
  let activeId = 'understand';
  let menuOpen = false;
  let indicatorFrame = 0;
  let scrollFrame = 0;
  let indicatorX = 0;
  let indicatorW = 0;

  function tabFor(id) {
    return links.find((link) => link.dataset.gxTab === id) || null;
  }

  function moveIndicator(instant = false) {
    const link = tabFor(activeId) || links[0];
    if (!link) return;
    const nextX = link.offsetLeft;
    const nextW = link.offsetWidth;
    if (nextX === indicatorX && nextW === indicatorW) return;
    indicatorX = nextX;
    indicatorW = nextW;
    if (instant) indicator.style.transition = 'none';
    indicator.style.width = `${nextW}px`;
    indicator.style.setProperty('--nav-indicator-x', `${nextX}px`);
    if (instant) {
      // Force the position to settle before restoring the spring transition.
      void indicator.offsetWidth;
      indicator.style.transition = '';
    }
  }

  function scheduleIndicator(instant = false) {
    window.cancelAnimationFrame(indicatorFrame);
    indicatorFrame = window.requestAnimationFrame(() => moveIndicator(instant));
  }

  function setActive(id, { instant = false } = {}) {
    if (!tabFor(id)) return;
    const changed = activeId !== id;
    activeId = id;
    links.forEach((link) => {
      const current = link.dataset.gxTab === id;
      link.classList.toggle('is-current', current);
      if (current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (changed || instant) moveIndicator(instant);
  }

  function scrollToTarget(target) {
    if (!target) return;
    const headerHeight = header.getBoundingClientRect().height;
    const top = target.id === 'top'
      ? 0
      : Math.max(0, target.getBoundingClientRect().top + window.scrollY - headerHeight - 12);
    window.scrollTo({ top, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }

  function setMenu(open, { restoreFocus = false } = {}) {
    if (menuOpen === open) return;
    menuOpen = open;
    menu.classList.toggle('is-open', open);
    menu.toggleAttribute('inert', !open);
    scrim.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起快捷菜单' : '打开快捷菜单');
    if (open) {
      const first = menu.querySelector('a, button');
      if (first) window.requestAnimationFrame(() => first.focus({ preventScroll: true }));
    } else if (restoreFocus) {
      toggle.focus({ preventScroll: true });
    }
  }

  // Resolve the current section from its top edge. This also behaves sensibly
  // when the page is zoomed (large-text mode) or content changes height.
  function updateActiveFromScroll() {
    scrollFrame = 0;
    const cutoff = header.getBoundingClientRect().height + Math.min(window.innerHeight * 0.26, 190);
    let next = sectionIds[0];
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= cutoff) next = section.id;
    }
    if (sections.length) {
      const last = sections[sections.length - 1];
      if (last.getBoundingClientRect().bottom <= cutoff + 90) next = last.id;
    }
    setActive(next);
  }

  function requestScrollUpdate() {
    if (scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(updateActiveFromScroll);
  }

  // Tab clicks: spring the marker to the new tab, then glide to the preview.
  links.forEach((link) => {
    link.addEventListener('click', (event) => {
      const id = link.dataset.gxTab;
      const target = document.getElementById(id);
      if (!target) return;
      event.preventDefault();
      setMenu(false);
      setActive(id);
      scrollToTarget(target);
      if (history.replaceState) history.replaceState(null, '', `#${id}`);
    });
  });

  // Other in-page header links (brand, primary CTA, quick menu).
  header.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link || link.hasAttribute('data-gx-tab')) return;
    const id = link.getAttribute('href').slice(1);
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    setMenu(false);
    if (tabFor(id)) setActive(id);
    else if (id === 'top' || id === 'ask') setActive(id === 'top' ? 'understand' : 'ask');
    scrollToTarget(target);
    if (history.replaceState) history.replaceState(null, '', `#${id}`);
  });

  toggle.addEventListener('click', () => setMenu(!menuOpen));
  scrim.addEventListener('click', () => setMenu(false, { restoreFocus: true }));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuOpen) {
      event.preventDefault();
      setMenu(false, { restoreFocus: true });
    }
  });

  // Close the drawer when focus or a click leaves the header.
  document.addEventListener('pointerdown', (event) => {
    if (!menuOpen || header.contains(event.target) || scrim.contains(event.target)) return;
    setMenu(false);
  });

  window.addEventListener('scroll', requestScrollUpdate, { passive: true });
  window.addEventListener('resize', () => scheduleIndicator());
  window.addEventListener('hashchange', () => {
    const id = window.location.hash.slice(1);
    if (tabFor(id)) setActive(id);
  });
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(() => scheduleIndicator());
    observer.observe(tabs);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => scheduleIndicator());

  const initialId = window.location.hash.slice(1);
  const initialTarget = document.getElementById(initialId);
  if (tabFor(initialId)) activeId = initialId;
  else if (initialTarget && initialTarget.id === 'ask') activeId = 'ask';
  setActive(activeId, { instant: true });
  // Reveal the marker only after its first position has been measured.
  window.requestAnimationFrame(() => {
    moveIndicator(true);
    tabs.classList.add('gx-nav-ready');
    header.classList.add('gx-nav-ready');
    updateActiveFromScroll();
  });
})();
