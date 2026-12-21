/* Shows a shimmer placeholder on images while they load.
   The image box already has its size from CSS or width/height attributes,
   so the placeholder fills the space without moving the layout. */
(function () {
  var SKIP_SELECTOR = '.nav-logo img, .branch-hero-logo, .hero-lockup, .hero-mark, [data-no-skeleton]';

  function update(img) {
    if (!img || img.tagName !== 'IMG') return;
    if (img.matches(SKIP_SELECTOR)) return;
    var src = img.getAttribute('src');
    var loading = !!src && !img.complete;
    img.classList.toggle('is-loading', loading);
  }

  function bind(img) {
    if (img.dataset.mediaSkeletonBound) return;
    img.dataset.mediaSkeletonBound = '1';
    img.addEventListener('load', function () { img.classList.remove('is-loading'); });
    img.addEventListener('error', function () { img.classList.remove('is-loading'); });
  }

  function scan(root) {
    var scope = root || document;
    if (scope.tagName === 'IMG') {
      bind(scope);
      update(scope);
      return;
    }
    scope.querySelectorAll('img').forEach(function (img) {
      bind(img);
      update(img);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { scan(); });
  } else {
    scan();
  }

  if (window.MutationObserver) {
    new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        if (m.type === 'attributes') { update(m.target); return; }
        m.addedNodes.forEach(function (node) {
          if (node.nodeType === 1) scan(node);
        });
      });
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src']
    });
  }
})();
