#!/usr/bin/env python3
"""Bundles src/settings into src/pkjs/settings_page.json, a single HTML page that
the phone app opens as a data: URL. Runs as part of `pebble build`."""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(name):
    with open(os.path.join(ROOT, 'src', 'settings', name), encoding='utf-8') as f:
        return f.read()


def inline(html, tag, replacement):
    if html.count(tag) != 1:
        raise ValueError('Expected exactly one {} in index.html'.format(tag))
    return html.replace(tag, replacement)


def main():
    html = read('index.html')
    html = inline(html, '<link rel="stylesheet" href="style.css">',
                  '<style>\n' + read('style.css') + '</style>')
    html = inline(html, '<script src="settings.js"></script>',
                  '<script>\n' + read('settings.js') + '</script>')

    with open(os.path.join(ROOT, 'src', 'pkjs', 'settings_page.json'), 'w', encoding='utf-8') as f:
        json.dump({'html': html}, f)


if __name__ == '__main__':
    main()
