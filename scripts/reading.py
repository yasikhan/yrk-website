#!/usr/bin/env python3
"""Keeps reading/books.json in step with Goodreads. Standard library only.

  reading.py sync           add new books from the public Goodreads widget (runs daily on GitHub)
  reading.py import <csv>   merge a full Goodreads export (My Books > Import and export)

The widget lists the 100 most recently read books, newest first, with no dates and with long
reviews cut short. The export has full reviews, but only the earliest date of a reread book.
So the two are merged, and a dated book is never deleted.

A book's "reads" are "YYYY-MM-DD", "YYYY-MM" or "YYYY", newest first. "cut" marks a review that
is only the opening lines; the next import replaces it.

A book with no read date uses the date it was added to Goodreads instead. Those added in
August 2020 are left out: that was a bulk add of books read before Yasi started tracking.
"""
import csv
import datetime
import html
import json
import os
import re
import sys
import urllib.request

USER = '120161200'
WIDGET = (f'https://www.goodreads.com/review/custom_widget/{USER}?num_books=100&shelf=read'
          '&show_author=1&show_cover=1&show_rating=1&show_review=1&show_title=1'
          '&sort=date_read&order=d')
BEFORE_TRACKING = '2020/08'
DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'reading', 'books.json')


def load():
    try:
        with open(DATA, encoding='utf-8') as f:
            return json.load(f)
    except FileNotFoundError:
        return []


def save(books):
    # Undated books keep their existing order, after everything dated.
    books.sort(key=lambda b: latest(b), reverse=True)
    text = json.dumps(books, ensure_ascii=False, indent=1) + '\n'
    os.makedirs(os.path.dirname(DATA), exist_ok=True)
    with open(DATA, 'w', encoding='utf-8') as f:
        f.write(text)


def latest(book):
    """Newest read as a full date. Goodreads sorts 'Dec 2026' as December 1st."""
    return max((full(r) for r in book['reads']), default='')


def full(date):
    return (date + '-01-01')[:10] if len(date) == 4 else (date + '-01')[:10]


def squash(text):
    return re.sub(r'\s+', ' ', text).strip()


def bare_title(title):
    """Drop a trailing series note: 'Orlanda (Series, #2)' -> 'Orlanda'."""
    return re.sub(r'\s*\([^()]*(#|\bSeries\b|\bClassics\b)[^()]*\)$', '', squash(title))


def plain_review(text):
    """Goodreads links books and people as '[b:Black Bag|236773511|...]'; keep just the name."""
    return re.sub(r'\[\w+:([^|\]]+)\|[^\]]*\]', r'\1', text).strip()


def letters(text):
    """For comparing a review with the widget's copy, which has no markup and hides spoilers."""
    text = re.sub(r'<spoiler>.*?</spoiler>|\[spoilers? removed\]', '', text, flags=re.S)
    return re.sub(r'[\W_]+', '', re.sub(r'<[^>]*>', '', text)).lower()


def number(value):
    n = float(value or 0)
    return int(n) if n == int(n) else n


# ---------- import ----------

def import_export(path):
    books = load()
    by_id = {b['id']: b for b in books}
    with open(path, encoding='utf-8-sig', newline='') as f:
        rows = [r for r in csv.DictReader(f) if r['Exclusive Shelf'] == 'read']
    if not rows:
        sys.exit('No read books in that file. Is it a Goodreads export?')

    skipped = {r['Book Id'] for r in rows
               if not r['Date Read'] and r['Date Added'].startswith(BEFORE_TRACKING)}
    rows = [r for r in rows if r['Book Id'] not in skipped]
    # A skipped book stays if sync has since seen it read.
    books = [b for b in books if b['id'] not in skipped or b['reads']]

    for row in rows:
        book = by_id.get(row['Book Id'])
        if not book:
            book = {'id': row['Book Id'], 'reads': []}
            by_id[book['id']] = book
            books.append(book)
        book['title'] = bare_title(book.get('title') or row['Title'])
        book['author'] = squash(row['Author'])
        book['rating'] = number(row['My Rating'])
        book['review'] = plain_review(row['My Review'])
        book.pop('cut', None)
        date = row['Date Read'].replace('/', '-')
        if date and not any(date.startswith(r) or r.startswith(date[:7]) for r in book['reads']):
            if int(row['Read Count'] or 0) <= 1:
                book['reads'] = []  # a single read: the export's date beats sync's estimate
            book['reads'] = sorted(book['reads'] + [date], reverse=True)
        if not book['reads']:
            book['reads'] = [row['Date Added'].replace('/', '-')]
    save(books)
    print(f'{len(books)} books on the site, {len(skipped)} from before tracking left out')


# ---------- sync ----------

def parse_widget(js):
    js = (js.replace('\\n', '\n').replace('\\"', '"').replace("\\'", "'").replace('\\/', '/'))
    found = []
    for chunk in js.split('gr_custom_each_container_')[1:]:
        def grab(pattern):
            m = re.search(pattern, chunk, re.S)
            return squash(html.unescape(re.sub(r'<[^>]*>', '', m.group(1)))) if m else ''
        cover = re.search(r'/books/\w+/(\d+)\.', chunk)
        link = re.search(r'/review/show/(\d+)', chunk)
        title = grab(r'gr_custom_title_">(.*?)</div>')
        if not (link and title):
            continue
        review = grab(r'gr_custom_review_">(.*?)</div>')
        found.append({
            'id': cover.group(1) if cover else '',
            'rid': link.group(1),
            'title': title,
            'author': re.sub(r'^by ', '', grab(r'gr_custom_author_">(.*?)</div>')),
            'rating': chunk.count('star_active'),
            'review': review,
        })
    return found


def in_order(dates):
    """Indexes of the longest run of dates that is still newest-first; the rest have moved."""
    best = []
    for i, d in enumerate(dates):
        prev = max((best[j] for j in range(i) if dates[j] >= d), key=len, default=[])
        best.append(prev + [i])
    return set(max(best, key=len, default=[]))


def sync(js, today):
    seen = parse_widget(js)
    if not seen:
        sys.exit('The Goodreads widget came back empty or changed shape. Nothing was changed.')
    books = load()
    by_rid = {b['rid']: b for b in books if b.get('rid')}
    by_id = {b['id']: b for b in books}
    matched = [by_rid.get(s['rid']) or by_id.get(s['id']) for s in seen]

    # Books whose stored date fits their place in the list anchor the ones that don't.
    dated = [i for i, b in enumerate(matched) if b and b['reads']]
    steady = in_order([latest(matched[i]) for i in dated])
    anchors = {dated[k]: latest(matched[dated[k]]) for k in steady}

    above = today
    for i, (s, book) in enumerate(zip(seen, matched)):
        if i in anchors:
            above = anchors[i]
        else:
            below = next((anchors[j] for j in range(i + 1, len(seen)) if j in anchors), '')
            if not book:
                book = {'id': s['id'] or 'r' + s['rid'], 'reads': [above]}
                books.append(book)
                print('new:', s['title'])
            elif below and latest(book) < below:
                book['reads'].insert(0, above)
                print('read again:' if len(book['reads']) > 1 else 'now dated:', s['title'])
        update(book, s)
    save(books)


def update(book, s):
    book['rid'] = s['rid']
    book['title'] = bare_title(s['title'])
    book['author'] = s['author'] or book.get('author', '')
    # The widget may round half stars; only a real change replaces the stored rating.
    if abs(s['rating'] - book.get('rating', 0)) >= 1:
        book['rating'] = s['rating']
    cut = s['review'].endswith('...')
    opening = letters(s['review'])
    if opening and not letters(book.get('review', '')).startswith(opening[:120]):
        book['review'] = s['review'][:-3].rstrip() + '…' if cut else s['review']
        book.pop('cut', None)
        if cut:
            book['cut'] = True
    book.setdefault('review', '')
    book.setdefault('rating', 0)


def main():
    if len(sys.argv) == 3 and sys.argv[1] == 'import':
        import_export(sys.argv[2])
    elif len(sys.argv) == 2 and sys.argv[1] == 'sync':
        request = urllib.request.Request(WIDGET, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(request, timeout=60) as r:
            js = r.read().decode('utf-8')
        sync(js, datetime.date.today().isoformat())
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
