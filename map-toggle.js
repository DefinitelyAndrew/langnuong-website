// 2D / 3D switch for the branch location maps.
// 2D keeps the embedded Google Map; 3D renders the same pin with MapLibre GL and
// OpenFreeMap's free vector tiles (no API key). MapLibre is loaded only when a
// visitor first asks for the 3D view, so pages without it stay light.
(function () {
  var MAPLIBRE_VERSION = '4.7.1';
  var MAPLIBRE_JS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@' + MAPLIBRE_VERSION + '/dist/maplibre-gl.js';
  var MAPLIBRE_CSS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@' + MAPLIBRE_VERSION + '/dist/maplibre-gl.css';
  var STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
  var loader = null;

  function loadMaplibre() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    if (loader) return loader;

    loader = new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS;
      document.head.appendChild(link);

      var script = document.createElement('script');
      script.src = MAPLIBRE_JS;
      script.async = true;
      script.onload = function () {
        window.maplibregl ? resolve(window.maplibregl) : reject(new Error('MapLibre did not start'));
      };
      script.onerror = function () {
        reject(new Error('Could not load MapLibre'));
      };
      document.head.appendChild(script);
    }).catch(function (error) {
      loader = null;
      throw error;
    });

    return loader;
  }

  // OpenFreeMap's Liberty style ships OpenMapTiles building heights, so the same
  // tiles can be extruded into a 3D city view.
  function addBuildings(map) {
    if (map.getLayer('ln-buildings-3d')) return;
    var style = map.getStyle();
    var sources = style.sources || {};
    var sourceName = sources.openmaptiles ? 'openmaptiles' : Object.keys(sources).filter(function (name) {
      return sources[name] && sources[name].type === 'vector';
    })[0];
    if (!sourceName) return;

    var firstLabel = null;
    (style.layers || []).some(function (layer) {
      if (layer.type === 'symbol') {
        firstLabel = layer.id;
        return true;
      }
      return false;
    });

    map.addLayer({
      id: 'ln-buildings-3d',
      type: 'fill-extrusion',
      source: sourceName,
      'source-layer': 'building',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': [
          'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 0],
          0, '#efe9dd', 30, '#e4d7c2', 90, '#d5c0a0', 200, '#c4a982'
        ],
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 10],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], ['get', 'min_height'], 0],
        'fill-extrusion-opacity': 0.92
      }
    }, firstLabel || undefined);
  }

  // A labelled pin, so the venue's name and address read straight off the map
  // instead of only appearing after a click, the way Google Maps labels a place.
  function pinElement(label) {
    var pin = document.createElement('div');
    pin.className = 'map-gl-pin';

    var dot = document.createElement('span');
    dot.className = 'map-gl-pin-dot';

    var text = document.createElement('span');
    text.className = 'map-gl-pin-label';
    text.textContent = label;

    pin.appendChild(dot);
    pin.appendChild(text);
    return pin;
  }

  function initBlock(block) {
    var twoD = block.querySelector('.map-wrap');
    if (!twoD) return;
    var lat = parseFloat(block.getAttribute('data-map-lat'));
    var lng = parseFloat(block.getAttribute('data-map-lng'));
    if (!isFinite(lat) || !isFinite(lng)) return;
    var label = block.getAttribute('data-map-label') || 'this location';
    var directions = block.getAttribute('data-map-directions') || '';

    var toolbar = document.createElement('div');
    toolbar.className = 'map-toolbar';
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', 'Map view');

    var twoDBtn = document.createElement('button');
    twoDBtn.type = 'button';
    twoDBtn.className = 'map-mode-btn';
    twoDBtn.textContent = '2D map';
    twoDBtn.setAttribute('aria-pressed', 'true');

    var threeDBtn = document.createElement('button');
    threeDBtn.type = 'button';
    threeDBtn.className = 'map-mode-btn';
    threeDBtn.textContent = '3D map';
    threeDBtn.setAttribute('aria-pressed', 'false');

    var note = document.createElement('span');
    note.className = 'map-toolbar-note';
    note.textContent = 'Google Maps · OpenFreeMap';

    toolbar.appendChild(twoDBtn);
    toolbar.appendChild(threeDBtn);
    toolbar.appendChild(note);
    block.insertBefore(toolbar, twoD);

    var threeD;
    var map = null;
    var loading = false;

    function show2D() {
      twoDBtn.setAttribute('aria-pressed', 'true');
      threeDBtn.setAttribute('aria-pressed', 'false');
      twoD.hidden = false;
      if (threeD) threeD.hidden = true;
    }

    function show3D() {
      twoDBtn.setAttribute('aria-pressed', 'false');
      threeDBtn.setAttribute('aria-pressed', 'true');
      twoD.hidden = true;

      if (!threeD) {
        threeD = document.createElement('div');
        threeD.className = 'map-wrap map-wrap-gl';
        block.appendChild(threeD);
      }
      threeD.hidden = false;

      if (map) {
        map.resize();
        return;
      }
      if (loading) return;
      loading = true;
      threeD.innerHTML = '<p class="map-gl-status">Loading the 3D map…</p>';

      loadMaplibre().then(function (maplibregl) {
        threeD.innerHTML = '';
        map = new maplibregl.Map({
          container: threeD,
          style: STYLE_URL,
          center: [lng, lat],
          zoom: 16.2,
          pitch: 60,
          bearing: -22,
          maxPitch: 75,
          attributionControl: true
        });
        map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
        map.addControl(new maplibregl.ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-left');

        new maplibregl.Marker({ element: pinElement(label), anchor: 'center' })
          .setLngLat([lng, lat])
          .addTo(map);

        map.on('load', function () {
          try {
            addBuildings(map);
          } catch (error) {
            // A style without building data simply stays a flat map.
          }
        });
        map.on('error', function (event) {
          if (event && event.error && !map.loaded()) {
            threeD.innerHTML = '<p class="map-gl-status">The 3D map could not load. ' +
              'Switch back to the 2D map, or ' +
              (directions
                ? '<a href="' + directions + '" target="_blank" rel="noopener noreferrer">open directions</a>.'
                : 'try again in a moment.') + '</p>';
          }
        });
      }).catch(function () {
        threeD.innerHTML = '<p class="map-gl-status">The 3D map could not load. ' +
          (directions
            ? '<a href="' + directions + '" target="_blank" rel="noopener noreferrer">Open directions instead</a>.'
            : 'Please use the 2D map.') + '</p>';
      }).finally(function () {
        loading = false;
      });
    }

    twoDBtn.addEventListener('click', show2D);
    threeDBtn.addEventListener('click', show3D);
  }

  function start() {
    Array.prototype.forEach.call(document.querySelectorAll('.map-wrap[data-map-lat]'), function (wrap) {
      // Wrap the existing Google Map in a block so the toggle sits above it.
      var block = document.createElement('div');
      block.className = 'map-block';
      block.setAttribute('data-map-lat', wrap.getAttribute('data-map-lat'));
      block.setAttribute('data-map-lng', wrap.getAttribute('data-map-lng'));
      block.setAttribute('data-map-label', wrap.getAttribute('data-map-label') || 'this location');
      if (wrap.getAttribute('data-map-directions')) {
        block.setAttribute('data-map-directions', wrap.getAttribute('data-map-directions'));
      }
      wrap.parentNode.insertBefore(block, wrap);
      block.appendChild(wrap);
      initBlock(block);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
