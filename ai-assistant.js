/* Small help assistant button for every public page.
 *
 * Shows a round "Need Help?" button in the bottom-right corner. Opening it shows a
 * small chat panel. Questions go to the ai-assistant Edge Function, which
 * holds the AI key and reads the site knowledge file (ai-knowledge.md).
 * The chat is kept in memory only and is cleared when the page reloads.
 */
(function () {
  if (window.__lnAiLoaded) return;
  window.__lnAiLoaded = true;

  var ENDPOINT = 'https://egggnxmzxbqdsqqlnvig.supabase.co/functions/v1/ai-assistant';
  var MAX_HISTORY = 10;

  var STYLES =
    '.ln-ai-btn{position:fixed;right:20px;bottom:20px;z-index:99980;display:inline-flex;' +
    'align-items:center;justify-content:center;gap:6px;height:46px;padding:0 15px;min-width:120px;border:0;' +
    'border-radius:999px;background:#143a22;color:#f6d879;font:700 13px/1 Arial,Helvetica,sans-serif;' +
    'letter-spacing:.08em;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.28);' +
    'transition:transform .15s,background .2s,opacity .4s,right .5s cubic-bezier(.34,1.3,.64,1)}' +
    '.ln-ai-btn--hidden{right:-140px!important;opacity:0;pointer-events:none}' +
    '.ln-ai-btn:hover{background:#1e5631;transform:translateY(-1px)}' +
    '.ln-ai-btn:focus-visible{outline:2px solid #f6d879;outline-offset:3px}' +
    '.ln-ai-btn svg{width:16px;height:16px;fill:currentColor;flex:0 0 auto}' +
    '.ln-ai-panel{position:fixed;right:20px;bottom:78px;z-index:99981;width:340px;' +
    'max-width:calc(100vw - 24px);height:min(480px,calc(100vh - 110px));display:flex;' +
    'flex-direction:column;background:#fff;border:1px solid #e5e0d8;border-radius:14px;' +
    'overflow:hidden;box-shadow:0 18px 44px rgba(0,0,0,.28);' +
    'font-family:"Gilroy","Be Vietnam Pro",Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222}' +
    '.ln-ai-panel[hidden]{display:none}' +
    '.ln-ai-head{display:flex;align-items:center;justify-content:space-between;gap:10px;' +
    'padding:11px 12px 11px 14px;background:#143a22;color:#fff}' +
    '.ln-ai-title{margin:0;font-size:.92rem;font-weight:700;letter-spacing:.02em;color:#fff}' +
    '.ln-ai-title span{display:block;margin-top:2px;font-size:.7rem;font-weight:400;color:#f6d879}' +
    '.ln-ai-close{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:#fff;' +
    'font:400 22px/1 Arial,Helvetica,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center}' +
    '.ln-ai-close:hover{background:rgba(255,255,255,.16)}' +
    '.ln-ai-close:focus-visible{outline:2px solid #f6d879;outline-offset:1px}' +
    '.ln-ai-messages{flex:1 1 auto;overflow-y:auto;padding:14px 12px;display:flex;flex-direction:column;' +
    'gap:9px;background:#faf6ef}' +
    '.ln-ai-msg{max-width:86%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}' +
    '.ln-ai-msg--bot{align-self:flex-start;background:#fff;border:1px solid #e5e0d8;' +
    'border-radius:12px 12px 12px 4px;color:#222}' +
    '.ln-ai-msg--user{align-self:flex-end;background:#1e5631;color:#fff;border-radius:12px 12px 4px 12px}' +
    '.ln-ai-msg--error{align-self:flex-start;background:#fdf0ec;border:1px solid #f0c9bf;color:#8c2a1a;' +
    'border-radius:12px 12px 12px 4px}' +
    '.ln-ai-msg a{color:#1e5631;text-decoration:underline;overflow-wrap:anywhere}' +
    '.ln-ai-msg a:hover{color:#143a22}' +
    '.ln-ai-typing{display:inline-flex;align-items:center;gap:4px;padding:10px 13px}' +
    '.ln-ai-typing span{width:6px;height:6px;border-radius:50%;background:#8a7a63;' +
    'animation:lnAiBounce 1.2s infinite ease-in-out}' +
    '.ln-ai-typing span:nth-child(2){animation-delay:.15s}' +
    '.ln-ai-typing span:nth-child(3){animation-delay:.3s}' +
    '@keyframes lnAiBounce{0%,60%,100%{transform:translateY(2px);opacity:.45}' +
    '30%{transform:translateY(-2px);opacity:1}}' +
    '@media (prefers-reduced-motion:reduce){.ln-ai-typing span{animation:none;opacity:.7}}' +
    '.ln-ai-retry{display:block;margin-top:8px;padding:6px 11px;border:1px solid #d9a99c;border-radius:8px;' +
    'background:#fff;color:#8c2a1a;font:700 .75rem/1 "Gilroy",Arial,sans-serif;cursor:pointer}' +
    '.ln-ai-retry:hover{background:#fbe3dc}' +
    '.ln-ai-retry:focus-visible{outline:2px solid #f6d879;outline-offset:1px}' +
    '.ln-ai-suggest{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}' +
    '.ln-ai-chip{border:1px solid #d9c9a5;background:#fff;color:#492200;border-radius:999px;' +
    'padding:6px 10px;font:inherit;font-size:.78rem;cursor:pointer}' +
    '.ln-ai-chip:hover{background:#fdf3d6}' +
    '.ln-ai-chip:focus-visible{outline:2px solid #f6d879;outline-offset:1px}' +
    '.ln-ai-form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e0d8;background:#fff}' +
    '.ln-ai-input{flex:1 1 auto;min-width:0;padding:9px 11px;border:1px solid #cfc7bb;border-radius:8px;' +
    'font:inherit;font-size:.88rem;color:#222;background:#fff}' +
    '.ln-ai-input:focus{outline:2px solid #f6d879;outline-offset:1px;border-color:#492200}' +
    '.ln-ai-send{flex:0 0 auto;padding:0 14px;border:0;border-radius:8px;background:#f6d879;color:#311700;' +
    'font:700 .78rem/1 "Gilroy",Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer}' +
    '.ln-ai-send:hover{background:#e8c04a}' +
    '.ln-ai-send:disabled,.ln-ai-input:disabled{opacity:.35;cursor:default;background:rgba(255,255,255,.45);' +
    'backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);color:rgba(0,0,0,.35);border-color:rgba(0,0,0,.1)}' +
    '@media (max-width:520px){.ln-ai-btn{right:14px;bottom:14px;height:42px;padding:0 13px}' +
    '.ln-ai-panel{left:12px;right:12px;bottom:68px;width:auto;max-width:none;' +
    'height:min(460px,calc(100vh - 96px))}}';

  var history = [];
  var busy = false;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Render markdown-lite: **bold**, *italic*, _underline_, [text](url), bare URLs.
  function renderMarkdown(text) {
    var frag = document.createDocumentFragment();
    // Combined regex: **bold** | *italic* | _underline_ | [label](url) | bare url
    var re = /\*\*(.+?)\*\*|\*(.+?)\*|_(.+?)_|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"']+)/g;
    var last = 0;
    var match;
    while ((match = re.exec(text))) {
      if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      if (match[1] != null) {
        // **bold**
        var b = document.createElement('strong');
        b.textContent = match[1];
        frag.appendChild(b);
      } else if (match[2] != null) {
        // *italic*
        var i = document.createElement('em');
        i.textContent = match[2];
        frag.appendChild(i);
      } else if (match[3] != null) {
        // _underline_
        var u = document.createElement('u');
        u.textContent = match[3];
        frag.appendChild(u);
      } else if (match[4] != null) {
        // [label](url)
        var link = document.createElement('a');
        link.href = match[5];
        link.textContent = match[4];
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        frag.appendChild(link);
      } else if (match[6] != null) {
        // bare URL
        var url = match[6].replace(/[.,;:!?)\]]+$/, '');
        var bareLink = document.createElement('a');
        bareLink.href = url;
        bareLink.textContent = url;
        bareLink.target = '_blank';
        bareLink.rel = 'noopener noreferrer';
        frag.appendChild(bareLink);
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    return frag;
  }

  function appendBubble(box, role, text, extraClass) {
    var bubble = el('div', 'ln-ai-msg ln-ai-msg--' + role + (extraClass ? ' ' + extraClass : ''));
    if (role === 'bot' && text) bubble.appendChild(renderMarkdown(text));
    else bubble.textContent = text == null ? '' : text;
    box.appendChild(bubble);
    box.scrollTop = box.scrollHeight;
    return bubble;
  }

  function addMessage(role, text, extraClass) {
    var box = document.getElementById('lnAiMessages');
    return box ? appendBubble(box, role, text, extraClass) : null;
  }

  function setBusy(state) {
    busy = state;
    var input = document.getElementById('lnAiInput');
    var send = document.getElementById('lnAiSend');
    if (input) input.disabled = state;
    if (send) send.disabled = state;
  }

  function showFailure(question, message) {
    var bubble = addMessage('bot', message, 'ln-ai-msg--error');
    if (!bubble) return;
    var retry = el('button', 'ln-ai-retry', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', function () {
      if (bubble.parentNode) bubble.remove();
      sendQuestion(question, true);
    });
    bubble.appendChild(retry);
    var box = document.getElementById('lnAiMessages');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function sendQuestion(text, isRetry) {
    var question = String(text || '').trim();
    if (!question || busy) return;

    if (!isRetry) {
      var chips = document.getElementById('lnAiSuggest');
      if (chips) chips.remove();
    }

    history.push({ role: 'user', content: question.slice(0, 1000) });
    if (!isRetry) addMessage('user', question);

    var input = document.getElementById('lnAiInput');
    if (input) input.value = '';
    setBusy(true);
    var thinking = addMessage('bot', '');
    if (thinking) {
      thinking.className = 'ln-ai-msg ln-ai-msg--bot ln-ai-typing';
      thinking.setAttribute('role', 'status');
      thinking.setAttribute('aria-label', 'Thinking');
      thinking.innerHTML = '<span></span><span></span><span></span>';
      var box = document.getElementById('lnAiMessages');
      if (box) box.scrollTop = box.scrollHeight;
    }

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page: window.location.pathname + window.location.search,
        title: document.title,
        messages: history.slice(-MAX_HISTORY)
      })
    })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (data) {
          return { ok: response.ok, status: response.status, data: data };
        });
      })
      .then(function (result) {
        if (thinking && thinking.parentNode) thinking.remove();
        if (result.ok && result.data && typeof result.data.reply === 'string' && result.data.reply.trim()) {
          var reply = result.data.reply.trim();
          history.push({ role: 'assistant', content: reply });
          addMessage('bot', reply);
        } else {
          // Drop the failed turn so the next question starts clean.
          history.pop();
          var message = (result.data && typeof result.data.error === 'string' && result.data.error) ||
            'The assistant failed to reply. Please try again.';
          showFailure(question, message);
        }
      })
      .catch(function () {
        if (thinking && thinking.parentNode) thinking.remove();
        history.pop();
        showFailure(question, 'The assistant failed to reply. Please try again.');
      })
      .then(function () {
        setBusy(false);
        var field = document.getElementById('lnAiInput');
        if (field && !document.getElementById('lnAiPanel').hidden) field.focus();
      });
  }

  function build() {
    var style = document.createElement('style');
    style.textContent = STYLES;
    document.head.appendChild(style);

    var button = el('button', 'ln-ai-btn');
    button.id = 'lnAiButton';
    button.type = 'button';
    button.setAttribute('aria-label', 'Open help chat');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'lnAiPanel');
    button.innerHTML = '<span>Need Help?</span>';

    var panel = el('section', 'ln-ai-panel');
    panel.id = 'lnAiPanel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Lang Nuong Vietnam help chat');

    var head = el('div', 'ln-ai-head');
    var title = el('h2', 'ln-ai-title', 'Lang Nuong Assistant');
    title.appendChild(el('span', null, 'Use this to ask about questions'));
    var close = el('button', 'ln-ai-close', '\u00d7');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close help chat');
    head.appendChild(title);
    head.appendChild(close);

    var messages = el('div', 'ln-ai-messages');
    messages.id = 'lnAiMessages';
    messages.setAttribute('aria-live', 'polite');
    appendBubble(messages, 'bot', 'Hi! Ask me about our restaurants, opening hours, menus or booking a table.');

    var suggest = el('div', 'ln-ai-suggest');
    suggest.id = 'lnAiSuggest';
    var chips = ['Opening hours', 'Where are you located?', 'How do I book a table?'];
    chips.forEach(function (label) {
      var chip = el('button', 'ln-ai-chip', label);
      chip.type = 'button';
      chip.addEventListener('click', function () { sendQuestion(label); });
      suggest.appendChild(chip);
    });
    messages.appendChild(suggest);

    var form = el('form', 'ln-ai-form');
    var input = el('input', 'ln-ai-input');
    input.id = 'lnAiInput';
    input.type = 'text';
    input.autocomplete = 'off';
    input.maxLength = 500;
    input.placeholder = 'Type your question…';
    input.setAttribute('aria-label', 'Your question');
    var send = el('button', 'ln-ai-send', 'Send');
    send.id = 'lnAiSend';
    send.type = 'submit';
    form.appendChild(input);
    form.appendChild(send);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      sendQuestion(input.value);
    });

    panel.appendChild(head);
    panel.appendChild(messages);
    panel.appendChild(form);

    function open() {
      panel.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      button.setAttribute('aria-label', 'Close help chat');
      button.querySelector('span').textContent = 'Close Chat';
      setTimeout(function () { input.focus(); }, 0);
    }
    function shut() {
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', 'Open help chat');
      button.querySelector('span').textContent = 'Need Help?';
      button.focus();
    }

    button.addEventListener('click', function () {
      if (panel.hidden) open(); else shut();
    });
    close.addEventListener('click', shut);
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !panel.hidden) shut();
    });

    document.body.appendChild(panel);
    document.body.appendChild(button);

    // Start hidden off-screen, then slide in after 5 seconds.
    button.classList.add('ln-ai-btn--hidden');
    setTimeout(function () {
      button.classList.remove('ln-ai-btn--hidden');
    }, 5000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
