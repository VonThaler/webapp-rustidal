/* Media Session bridge (sector F).
 *
 * Registers play/pause/next/previous handlers only where TIDAL has not claimed
 * them, re-registers after TIDAL navigation, and removes only our handlers on
 * destroy. Existing handlers cannot be read back from the Media Session API,
 * so we wrap setActionHandler: anything TIDAL sets from now on is recorded as
 * external and never overridden. Handlers TIDAL set *before* injection are
 * replaced once by ours, which delegate straight back to TIDAL's own buttons
 * via RD.action, so behaviour is preserved either way.
 */
return (function (RD) {
  var mediaSession = navigator.mediaSession;
  if (!mediaSession || typeof mediaSession.setActionHandler !== 'function') {
    return {};
  }

  var COMMANDS = {
    play: 'play',
    pause: 'pause',
    nexttrack: 'next',
    previoustrack: 'previous',
  };
  var ACTIONS = Object.keys(COMMANDS);
  // action -> 'ours' | 'external' | 'none'
  var owner = Object.create(null);
  var handlers = Object.create(null);
  var original = mediaSession.setActionHandler;

  ACTIONS.forEach(function (action) {
    var handler = function () { RD.action(COMMANDS[action]); };
    handler.__rdMediaHandler = true;
    handlers[action] = handler;
  });

  var wrapper = function (action, handler) {
    if (!handler) owner[action] = 'none';
    else if (handler.__rdMediaHandler) owner[action] = 'ours';
    else owner[action] = 'external';
    return original.call(mediaSession, action, handler);
  };
  try {
    mediaSession.setActionHandler = wrapper;
  } catch (e) {
    return {};
  }

  function register() {
    ACTIONS.forEach(function (action) {
      if (owner[action] === 'external') return;
      try {
        mediaSession.setActionHandler(action, handlers[action]);
      } catch (e) {
        /* unsupported action on this platform */
      }
    });
  }

  register();

  // TIDAL is a single-page app: re-register when the URL changes or a new
  // track starts (TIDAL may have reset or replaced handlers meanwhile).
  var lastHref = location.href;
  var timer = setInterval(function () {
    if (location.href === lastHref) return;
    lastHref = location.href;
    register();
  }, 1000);
  function onTrack() { register(); }
  document.addEventListener('rd:track', onTrack);

  function destroy() {
    clearInterval(timer);
    document.removeEventListener('rd:track', onTrack);
    ACTIONS.forEach(function (action) {
      if (owner[action] !== 'ours') return;
      try {
        original.call(mediaSession, action, null);
      } catch (e) {
        /* ignore */
      }
      owner[action] = 'none';
    });
    if (mediaSession.setActionHandler === wrapper) {
      try {
        delete mediaSession.setActionHandler;
      } catch (e) {
        mediaSession.setActionHandler = original;
      }
    }
  }

  return { destroy: destroy };
})(RD);
