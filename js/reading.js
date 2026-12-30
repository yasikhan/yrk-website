// Sets reading/books.json as a reading log: a section per year, newest first. A title with a review is
// underlined with an arrow beside it, and either one opens it in place.
(function() {
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'];
  var STARS = [
    'M6.1 .7 7.6 4.3 11.4 4.5 8.5 7 9.5 10.9 6 8.8 2.7 11 3.6 7.1 .6 4.6 4.5 4.2Z',
    'M5.8 .9 7.3 4.1 11.2 4.8 8.3 7.2 9 11.1 5.9 9 2.4 10.8 3.4 7 .8 4.3 4.6 4.3Z',
    'M6.2 1 7.4 4.5 11.3 4.4 8.2 6.9 9.4 10.7 6.1 8.6 3 11.1 3.7 7.2 .7 4.9 4.6 4.4Z'
  ];
  var log = document.getElementById('reading-log');
  var jump = document.getElementById('reading-years');
  var filter = document.getElementById('reading-filter');
  var all = [];

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  // Straight quotes and hyphens become the book versions, as in the essays.
  function typeset(text) {
    return text
      .replace(/(^|[\s\uE001(\[“‘—–\/-])"/g, '$1“').replace(/"/g, '”')
      .replace(/(^|[\s\uE001(\[“—–\/-])'(?!\d0?s)/g, '$1‘').replace(/'/g, '’')
      .replace(/\s+--?\s+/g, ' – ').replace(/--/g, '—').replace(/\.\.\./g, '…');
  }

  // Long subtitles are dropped from the line; the full title stays in the tooltip.
  function shortTitle(title) {
    return title.length > 60 && title.indexOf(': ') > 3 ? title.slice(0, title.indexOf(': ')) : title;
  }

  // Gold is for books on the Goodreads favorites shelf, not for every five.
  function stars(rating, gold) {
    var box = el('span', 'reading-stars' + (gold ? ' gold' : ''));
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', rating + (rating === 1 ? ' star' : ' stars'));
    var svg = '';
    for (var i = 0; i < Math.ceil(rating); i++) {
      var width = rating - i < 1 ? 6 : 12;
      svg += '<svg width="' + width + '" height="12" viewBox="0 0 ' + width + ' 12" aria-hidden="true"><path d="' +
        STARS[i % STARS.length] + '" fill="currentColor"/></svg>';
    }
    box.innerHTML = svg;
    return box;
  }

  function spoiler() {
    var btn = el('button', 'reading-spoiler', 'spoiler');
    var body = el('span');
    btn.type = 'button';
    body.hidden = true;
    body.tabIndex = -1;
    btn.addEventListener('click', function() {
      body.hidden = false;
      body.focus({ preventScroll: true });
      btn.remove();
    });
    return { btn: btn, body: body };
  }

  // Goodreads reviews carry a little HTML. Known tags are rebuilt by hand; anything else is dropped.
  function review(html) {
    var box = el('div', 'essay-text');
    var stack = [];
    var hiding = null;

    function top() { return stack[stack.length - 1]; }
    function paragraph() { stack = [box.appendChild(el('p'))]; }

    paragraph();
    typesetParts(html).forEach(function(part) {
      var tag = part.match(/^<(\/?)(\w+)([^>]*)>$/);
      if (!tag) { top().appendChild(document.createTextNode(part)); return; }
      var name = tag[2].toLowerCase();
      if (name === 'br') {
        // A break inside a spoiler stays inside it, so hidden text can't escape.
        if (hiding) hiding.appendChild(el('br'));
        else paragraph();
      } else if (tag[1]) {
        if (name === 'spoiler') hiding = null;
        if (stack.length > 1 && /^(i|em|b|strong|u|a|spoiler)$/.test(name)) stack.pop();
      } else if (name === 'spoiler') {
        var s = spoiler();
        top().appendChild(s.btn);
        top().appendChild(s.body);
        hiding = s.body;
        stack.push(s.body);
      } else if (/^(i|em|u)$/.test(name)) {
        stack.push(top().appendChild(el('em')));
      } else if (/^(b|strong)$/.test(name)) {
        stack.push(top().appendChild(el('strong')));
      } else if (name === 'a') {
        var link = el('a');
        var href = tag[3].match(/href="(https?:[^"]+)"/);
        if (href) link.href = href[1];
        stack.push(top().appendChild(link));
      }
    });
    box.querySelectorAll('p').forEach(function(p) { if (!p.textContent.trim()) p.remove(); });
    return box;
  }

  // Quotes are curled across the whole review, so tags don't confuse opening and closing.
  function typesetParts(html) {
    var tags = [];
    var text = html.replace(/<\/?[a-z]+[^>]*>/gi, function(t) {
      tags.push(t);
      return /^<br/i.test(t) ? '\uE000\n' : t[1] === '/' ? '\uE000' : '\uE001';
    });
    var out = [];
    typeset(text).split(/[\uE000\uE001]/).forEach(function(piece, i) {
      if (i) out.push(tags[i - 1]);
      if (piece) out.push(piece);
    });
    return out;
  }

  // "2026-12-29" -> "December 29, 2026"; "2026-12" -> "December 2026".
  function longDate(date) {
    var parts = date.split('-');
    var month = MONTHS[parts[1] - 1];
    if (!month) return parts[0];
    return month + (parts[2] ? ' ' + Number(parts[2]) + ', ' : ' ') + parts[0];
  }

  function entry(book, date, month) {
    var item = el('article', 'reading-entry');
    var head = el('h3', 'reading-title');
    var title = el('cite', '', typeset(shortTitle(book.title)));
    if (shortTitle(book.title) !== book.title) title.title = book.title;
    var toggle = book.review && el('button', 'reading-toggle');
    if (toggle) {
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.appendChild(title);
    }
    head.appendChild(toggle || title);
    head.appendChild(document.createTextNode(' '));
    head.appendChild(el('span', 'reading-author', 'by ' + typeset(book.author)));
    if (month) item.appendChild(el('div', 'reading-month', month));
    item.appendChild(head);
    if (book.rating) item.appendChild(stars(book.rating, book.favorite));
    if (toggle) {
      // The arrow repeats the title's button for the mouse; screen readers only need the button.
      var tag = el('span', 'reading-tag');
      tag.setAttribute('aria-hidden', 'true');
      tag.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path class="ring" d="M13 2.3 C6.8 1.6 2.2 6 2.3 12.1 C2.4 18 6.7 21.9 12.3 21.7 C18 21.5 21.9 17.2 21.7 11.7 C21.5 6.2 17.6 2.4 11.4 2.6" stroke-width="1.1"/><path class="caret" d="M7.8 10.2 Q10.2 12.6 12 14.8 Q14 12.2 16.3 9.9" stroke-width="1.6"/></svg>';
      head.after(' ', tag);
      toggle.setAttribute('aria-label', title.textContent + ', review');

      var text = null;
      var flip = function() {
        if (!text) {
          text = item.appendChild(review(book.review));
          // Reads run newest first, so every one but the last is a reread.
          var reread = book.reads.indexOf(date) < book.reads.length - 1;
          var when = el('time', 'reading-date', longDate(date) + (reread ? ', reread' : ''));
          when.dateTime = date;
          text.prepend(when);
          text.hidden = true;
        }
        text.hidden = !text.hidden;
        toggle.setAttribute('aria-expanded', !text.hidden);
        item.classList.toggle('open', !text.hidden);
      };
      toggle.addEventListener('click', flip);
      tag.addEventListener('click', flip);
    }
    return item;
  }

  function render(books) {
    var years = {};
    log.textContent = jump.textContent = '';
    books.forEach(function(book) {
      // A reread is listed under each reading, with its review every time.
      (book.reads.length ? book.reads : ['']).forEach(function(date) {
        var year = date.slice(0, 4);
        (years[year] = years[year] || []).push({ book: book, date: date });
      });
    });

    // Integer-like keys come out ascending; '' (undated) is handled last.
    Object.keys(years).filter(Boolean).reverse().concat(years[''] ? '' : []).forEach(function(year) {
      var section = el('section', 'reading-year' + (year ? '' : ' undated'));
      if (year) {
        section.id = year;
        section.appendChild(el('h2', '', year));
        var link = el('a', '', year);
        link.href = '#' + year;
        jump.appendChild(link);
        years[year].sort(function(a, b) {
          return (b.date + '-01').slice(0, 10).localeCompare((a.date + '-01').slice(0, 10));
        });
      }
      var list = section.appendChild(el('div', 'reading-list'));
      var last = '';
      years[year].forEach(function(read) {
        var month = MONTHS[read.date.slice(5, 7) - 1] || '';
        list.appendChild(entry(read.book, read.date, month === last ? '' : month));
        last = month;
      });
      log.appendChild(section);
    });
  }

  // Months are named on the first book shown, so the filter re-sets the whole list.
  filter.innerHTML = stars(5).innerHTML;
  filter.addEventListener('click', function() {
    var only = filter.getAttribute('aria-pressed') !== 'true';
    filter.setAttribute('aria-pressed', only);
    render(only ? all.filter(function(book) { return book.favorite; }) : all);
  });

  fetch('/reading/books.json', { cache: 'no-cache' })
    .then(function(r) { return r.json(); })
    .then(function(books) {
      all = books;
      render(all);
      var target = location.hash && document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    });
})();
