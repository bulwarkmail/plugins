"""Deterministic stand-ins for Immich, Papra, LanguageTool and LibreTranslate
(standard library only), all on one port under path prefixes. The compose
service `apps-mocks` runs it on http://localhost:18098.

    python test-env/mocks/apps.py [--port 18098]

Routes, keys and fixed data are documented in mocks/README.md. Uploads live
in memory; POST /__reset clears them.
"""
import argparse
import base64
import hashlib
import json
import re
import struct
import threading
import zlib
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlparse

IMMICH_KEY = 'test-immich-key'
PAPRA_TOKEN = 'test-papra-token'
LT_TOKEN = 'test-lt-token'
LIBRE_KEY = 'test-libretranslate-key'

LOCK = threading.Lock()
REQUESTS = deque(maxlen=50)
SECRET_HEADERS = {'authorization', 'x-api-key', 'cookie', 'proxy-authorization'}


# --------------------------------------------------------------------------
# Generated media: PNG images and one-page PDFs
# --------------------------------------------------------------------------

def _chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def make_png(w, h, row):
    raw = b''.join(b'\x00' + row(y) for y in range(h))
    return (b'\x89PNG\r\n\x1a\n'
            + _chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + _chunk(b'IDAT', zlib.compress(raw, 9))
            + _chunk(b'IEND', b''))


def hexrgb(value):
    return bytes(int(value[i:i + 2], 16) for i in (1, 3, 5))


def pattern_rows(kind, w, h, c1, c2):
    """A row function for one of the simple patterns, scaled to w x h."""
    a, b = hexrgb(c1), hexrgb(c2)
    unit = max(4, w // 16)
    if kind == 'solid':
        line = a * w
        return lambda y: line
    if kind == 'hstripes':
        la, lb = a * w, b * w
        return lambda y: la if (y // unit) % 2 == 0 else lb
    if kind == 'vstripes':
        line = ((a * unit + b * unit) * (w // (2 * unit) + 1))[:w * 3]
        return lambda y: line
    if kind == 'checker':
        r1 = ((a * unit + b * unit) * (w // (2 * unit) + 1))[:w * 3]
        r2 = ((b * unit + a * unit) * (w // (2 * unit) + 1))[:w * 3]
        return lambda y: r1 if (y // unit) % 2 == 0 else r2
    if kind == 'split':  # diagonal from top left to bottom right
        return lambda y: a * (w * y // h) + b * (w - w * y // h)
    if kind == 'horizon':
        line_a, line_b = a * w, b * w
        return lambda y: line_a if y < h * 3 // 5 else line_b
    if kind == 'gradient':
        def grad(y):
            t = y / max(1, h - 1)
            return bytes(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) * w
        return grad
    if kind == 'sun':  # a disc of c2 on c1
        cx, cy, r = w // 2, h // 2, min(w, h) // 3

        def sun(y):
            d = r * r - (y - cy) ** 2
            if d <= 0:
                return a * w
            half = int(d ** 0.5)
            left = max(0, cx - half)
            right = min(w, cx + half)
            return a * left + b * (right - left) + a * (w - right)
        return sun
    raise ValueError(kind)


def make_pdf(lines):
    """A minimal valid one-page PDF (A4) showing the lines in Helvetica."""
    def esc(s):
        return s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
    ops = ['BT', '/F1 20 Tf', '72 760 Td', f'({esc(lines[0])}) Tj', '/F1 12 Tf']
    for line in lines[1:]:
        ops += ['0 -22 Td', f'({esc(line)}) Tj']
    ops.append('ET')
    stream = '\n'.join(ops).encode('latin-1')
    objects = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        b'<< /Length ' + str(len(stream)).encode() + b' >>\nstream\n' + stream + b'\nendstream',
    ]
    out = bytearray(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f'{i} 0 obj\n'.encode() + body + b'\nendobj\n'
    xref = len(out)
    out += f'xref\n0 {len(objects) + 1}\n0000000000 65535 f \n'.encode()
    for off in offsets:
        out += f'{off:010d} 00000 n \n'.encode()
    out += f'trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
    return bytes(out)


# --------------------------------------------------------------------------
# Immich fixtures
# --------------------------------------------------------------------------

IMMICH_USER = {
    'id': 'b1000000-0000-4000-8000-000000000001',
    'email': 'alice@example.org',
    'name': 'Alice Example',
    'profileImagePath': '',
    'avatarColor': 'primary',
    'profileChangedAt': '2026-01-05T09:00:00.000Z',
    'storageLabel': 'alice',
    'shouldChangePassword': False,
    'isAdmin': False,
    'createdAt': '2026-01-05T09:00:00.000Z',
    'updatedAt': '2026-01-05T09:00:00.000Z',
    'deletedAt': None,
    'oauthId': '',
    'quotaSizeInBytes': None,
    'quotaUsageInBytes': 0,
    'status': 'active',
    'license': None,
}

# id suffix, file name, local date, pattern, colours, words for smart search
IMMICH_FIXTURES = [
    (1, 'IMG_4120.png', '2026-10-12T08:14:05.000Z', 'sun', '#2f5d8c', '#f5a623', 'sunrise lake morning water'),
    (2, 'IMG_4118.png', '2026-10-11T17:42:10.000Z', 'gradient', '#4b2a7b', '#f08a4b', 'sunset sky evening'),
    (3, 'IMG_4105.png', '2026-10-09T12:03:44.000Z', 'horizon', '#7fb3e0', '#4f8a3c', 'meadow landscape field sky'),
    (4, 'IMG_4099.png', '2026-10-08T15:30:00.000Z', 'checker', '#8a8f98', '#f2f2f2', 'office floor team offsite'),
    (5, 'IMG_4093.png', '2026-10-08T10:12:51.000Z', 'vstripes', '#1f8a8a', '#ffffff', 'whiteboard team offsite workshop'),
    (6, 'Product_front.png', '2026-09-30T14:00:00.000Z', 'split', '#c0392b', '#fafafa', 'product shot front'),
    (7, 'Product_side.png', '2026-09-30T14:05:00.000Z', 'hstripes', '#1b2a4a', '#f4d03f', 'product shot side'),
    (8, 'Product_box.png', '2026-09-29T09:45:00.000Z', 'solid', '#2e6b3f', '#2e6b3f', 'product box packaging'),
]

# The last field: someone else's album, shared with the user.
IMMICH_ALBUMS = [
    ('c1000000-0000-4000-8000-000000000001', 'Team offsite 2026', 'Two days at the lake.', [3, 4, 5, 1], False),
    ('c1000000-0000-4000-8000-000000000002', 'Product shots', 'For the October catalogue.', [6, 7, 8], True),
]

ORIGINAL_SIZE = (800, 600)
THUMB_SIZE = (250, 188)
PREVIEW_SIZE = (1440, 1080)


def asset_id(n):
    return f'a1000000-0000-4000-8000-{n:012d}'


class ImmichAsset:
    def __init__(self, n, name, taken, kind, c1, c2, words, data=None, mime=None, uploaded=False):
        self.n, self.name, self.taken, self.kind = n, name, taken, kind
        self.c1, self.c2, self.words, self.uploaded = c1, c2, words, uploaded
        self._data = data
        self.mime = mime or 'image/png'
        self._thumbs = {}

    @property
    def id(self):
        return asset_id(self.n)

    def original(self):
        if self._data is None:
            w, h = ORIGINAL_SIZE
            self._data = make_png(w, h, pattern_rows(self.kind, w, h, self.c1, self.c2))
        return self._data

    def thumbnail(self, size):
        if self.uploaded:
            # An uploaded PNG stands in for its own thumbnail; anything else gets a grey tile.
            if self.mime == 'image/png':
                return self._data
            size = 'thumbnail'
            if 'grey' not in self._thumbs:
                w, h = THUMB_SIZE
                self._thumbs['grey'] = make_png(w, h, pattern_rows('solid', w, h, '#9aa0a6', '#9aa0a6'))
            return self._thumbs['grey']
        if size not in self._thumbs:
            w, h = PREVIEW_SIZE if size in ('preview', 'fullsize') else THUMB_SIZE
            self._thumbs[size] = make_png(w, h, pattern_rows(self.kind, w, h, self.c1, self.c2))
        return self._thumbs[size]

    def checksum(self):
        return base64.b64encode(hashlib.sha1(self.original()).digest()).decode()

    def dto(self):
        data = self.original()
        is_video = self.mime.startswith('video/')
        ext = self.name.rsplit('.', 1)[-1].lower() if '.' in self.name else ''
        return {
            'id': self.id,
            'deviceAssetId': f'mock-{self.n}',
            'ownerId': IMMICH_USER['id'],
            'owner': None,
            'deviceId': 'bulwark-webmail' if self.uploaded else 'Pixel 9',
            'libraryId': None,
            'type': 'VIDEO' if is_video else 'IMAGE',
            'originalPath': f'upload/library/alice/2026/{self.name}',
            'originalFileName': self.name,
            'originalMimeType': self.mime,
            'thumbhash': None,
            'fileCreatedAt': self.taken,
            'fileModifiedAt': self.taken,
            'localDateTime': self.taken,
            'updatedAt': self.taken,
            'createdAt': self.taken,
            'isFavorite': False,
            'isArchived': False,
            'isTrashed': False,
            'isOffline': False,
            'visibility': 'timeline',
            'duration': '0:00:00.00000',
            'exifInfo': {
                'make': None if self.uploaded else 'Google',
                'model': None if self.uploaded else 'Pixel 9',
                'exifImageWidth': None if self.uploaded else ORIGINAL_SIZE[0],
                'exifImageHeight': None if self.uploaded else ORIGINAL_SIZE[1],
                'fileSizeInByte': len(data),
                'dateTimeOriginal': self.taken,
                'description': '',
                'city': None, 'state': None, 'country': None,
            },
            'livePhotoVideoId': None,
            'tags': [],
            'people': [],
            'unassignedFaces': [],
            'checksum': self.checksum(),
            'stack': None,
            'duplicateId': None,
            'hasMetadata': True,
            'resized': True,
            'isEdited': False,
            'fileExtension': ext,
        }


IMMICH_BASE_ASSETS = [ImmichAsset(*f) for f in IMMICH_FIXTURES]


# --------------------------------------------------------------------------
# Papra fixtures
# --------------------------------------------------------------------------

PAPRA_USER_ID = 'usr_mock000000000000000001'
PAPRA_ORGS = [
    {'id': 'org_mock000000000000000001', 'name': 'Example Studio', 'createdAt': '2026-02-01T08:00:00.000Z', 'updatedAt': '2026-02-01T08:00:00.000Z'},
    {'id': 'org_mock000000000000000002', 'name': 'Home', 'createdAt': '2026-02-03T19:30:00.000Z', 'updatedAt': '2026-02-03T19:30:00.000Z'},
]
PAPRA_TAGS = {
    'invoice': {'id': 'tag_mock000000000000000001', 'name': 'Invoice', 'color': '#d9480f', 'description': ''},
    'contract': {'id': 'tag_mock000000000000000002', 'name': 'Contract', 'color': '#1c7ed6', 'description': ''},
    'notes': {'id': 'tag_mock000000000000000003', 'name': 'Notes', 'color': '#37b24d', 'description': ''},
    'tax': {'id': 'tag_mock000000000000000004', 'name': 'Tax', 'color': '#ae3ec9', 'description': ''},
    'car': {'id': 'tag_mock000000000000000005', 'name': 'Car', 'color': '#495057', 'description': ''},
}
# org index, file name, created, tags, text lines
PAPRA_FIXTURES = [
    (0, 'Invoice October 2026.pdf', '2026-10-13T09:10:00.000Z', ['invoice'],
     ['Invoice 2026-1042', 'Example Studio, October 2026', 'Web hosting, 12 months: 240.00 EUR', 'Total due by 2026-10-31: 240.00 EUR']),
    (0, 'Office lease agreement.pdf', '2026-09-02T14:25:00.000Z', ['contract'],
     ['Office lease agreement', 'Between Example Studio and Harbour Properties', 'Term: 1 November 2026 to 31 October 2029', 'Monthly rent: 1,850.00 EUR']),
    (0, 'Meeting notes 2026-10-12.pdf', '2026-10-12T16:40:00.000Z', ['notes'],
     ['Meeting notes, 12 October 2026', 'Attendees: Alice, Bob, Carol', 'Decision: launch the catalogue on 3 November', 'Next meeting: Thursday']),
    (0, 'Insurance policy 2026.pdf', '2026-03-18T11:00:00.000Z', ['contract'],
     ['Business liability insurance', 'Policy number BL-2026-55817', 'Covered from 1 April 2026 to 31 March 2027']),
    (1, 'Tax return 2025.pdf', '2026-05-28T20:15:00.000Z', ['tax'],
     ['Income tax return 2025', 'Filed on 28 May 2026', 'Refund expected: 412.50 EUR']),
    (1, 'Car service receipt.pdf', '2026-08-21T10:05:00.000Z', ['car', 'invoice'],
     ['Car service receipt', 'Inspection and oil change', 'Mileage 48,210 km', 'Paid: 289.90 EUR']),
]


def papra_doc(n, org_id, name, created, tags, content, data, mime='application/pdf'):
    return {
        'id': f'doc_mock{n:018d}',
        'organizationId': org_id,
        'createdBy': PAPRA_USER_ID,
        'name': name,
        'originalName': name,
        'originalSize': len(data),
        'originalStorageKey': f'{org_id}/originals/doc_mock{n:018d}',
        'originalSha256Hash': hashlib.sha256(data).hexdigest(),
        'mimeType': mime,
        'content': content,
        'createdAt': created,
        'updatedAt': created,
        'isDeleted': False,
        'deletedAt': None,
        'deletedBy': None,
        'tags': [dict(PAPRA_TAGS[t]) for t in tags],
        '_data': data,
    }


PAPRA_BASE_DOCS = []
for _i, (_org, _name, _created, _tags, _lines) in enumerate(PAPRA_FIXTURES, 1):
    _pdf = make_pdf(_lines)
    PAPRA_BASE_DOCS.append(papra_doc(_i, PAPRA_ORGS[_org]['id'], _name, _created, _tags, '\n'.join(_lines), _pdf))


# --------------------------------------------------------------------------
# State
# --------------------------------------------------------------------------

STATE = {}


def reset_state():
    with LOCK:
        STATE.clear()
        STATE['immich_uploads'] = []
        STATE['immich_next'] = 101
        STATE['papra_uploads'] = []
        STATE['papra_next'] = 101
        REQUESTS.clear()


reset_state()


def immich_assets():
    return IMMICH_BASE_ASSETS + STATE['immich_uploads']


def papra_docs():
    return PAPRA_BASE_DOCS + STATE['papra_uploads']


# --------------------------------------------------------------------------
# Multipart
# --------------------------------------------------------------------------

def parse_multipart(body, content_type):
    """{name: str | {'filename', 'type', 'data'}} from a multipart/form-data body."""
    m = re.search(r'boundary="?([^";]+)"?', content_type or '')
    if not m:
        return None
    boundary = b'--' + m.group(1).encode()
    fields = {}
    for part in body.split(boundary)[1:]:
        if part.startswith(b'--'):
            break
        part = part[2:] if part.startswith(b'\r\n') else part
        head, sep, data = part.partition(b'\r\n\r\n')
        if not sep:
            continue
        if data.endswith(b'\r\n'):
            data = data[:-2]
        headers = {}
        for line in head.decode('utf-8', 'replace').split('\r\n'):
            k, _, v = line.partition(':')
            headers[k.strip().lower()] = v.strip()
        disp = headers.get('content-disposition', '')
        name = re.search(r'\bname="((?:[^"\\]|\\.)*)"', disp)
        filename = re.search(r'\bfilename="((?:[^"\\]|\\.)*)"', disp)
        if not name:
            continue
        key = name.group(1).replace('\\"', '"')
        if filename:
            fields[key] = {'filename': filename.group(1).replace('\\"', '"').replace('\\\\', '\\'),
                           'type': headers.get('content-type', 'application/octet-stream'), 'data': data}
        else:
            fields[key] = data.decode('utf-8', 'replace')
    return fields


def disposition(kind, name):
    ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', '_', name)
    return f'{kind}; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(name)}'


# --------------------------------------------------------------------------
# LanguageTool
# --------------------------------------------------------------------------

LT_LANGUAGES = {
    'ar': 'Arabic', 'ast-ES': 'Asturian', 'be-BY': 'Belarusian', 'br-FR': 'Breton', 'ca-ES': 'Catalan',
    'ca-ES-valencia': 'Catalan (Valencian)', 'crh-UA': 'Crimean Tatar', 'da-DK': 'Danish',
    'de': 'German', 'de-AT': 'German (Austria)', 'de-CH': 'German (Swiss)', 'de-DE': 'German (Germany)',
    'el-GR': 'Greek', 'en': 'English', 'en-AU': 'English (Australian)', 'en-CA': 'English (Canadian)',
    'en-GB': 'English (GB)', 'en-NZ': 'English (New Zealand)', 'en-US': 'English (US)',
    'en-ZA': 'English (South African)', 'eo': 'Esperanto', 'es': 'Spanish', 'es-AR': 'Spanish (voseo)',
    'fa': 'Persian', 'fr': 'French', 'fr-BE': 'French (Belgium)', 'fr-CA': 'French (Canada)',
    'fr-CH': 'French (Switzerland)', 'ga-IE': 'Irish', 'gl-ES': 'Galician', 'it': 'Italian',
    'ja-JP': 'Japanese', 'km-KH': 'Khmer', 'nb': 'Norwegian (Bokmål)', 'nl': 'Dutch', 'nl-BE': 'Dutch (Belgium)',
    'no': 'Norwegian (Bokmål)', 'pl-PL': 'Polish', 'pt': 'Portuguese', 'pt-AO': 'Portuguese (Angola preAO)',
    'pt-BR': 'Portuguese (Brazil)', 'pt-MZ': 'Portuguese (Moçambique preAO)', 'pt-PT': 'Portuguese (Portugal)',
    'ro-RO': 'Romanian', 'ru-RU': 'Russian', 'sk-SK': 'Slovak', 'sl-SI': 'Slovenian', 'sv': 'Swedish',
    'ta-IN': 'Tamil', 'tl-PH': 'Tagalog', 'uk-UA': 'Ukrainian', 'zh-CN': 'Chinese',
}
LT_DEFAULT_VARIANT = {'en': 'en-US', 'de': 'de-DE', 'pt': 'pt-PT', 'ca': 'ca-ES'}

SPELLING = {
    'en': {'teh': ['the', 'ten', 'tea'], 'recieve': ['receive'], 'recieved': ['received'],
           'seperate': ['separate'], 'definately': ['definitely', 'defiantly'], 'occured': ['occurred'],
           'untill': ['until'], 'adress': ['address'], 'tommorow': ['tomorrow']},
    'de': {'Standart': ['Standard'], 'Standarts': ['Standards'], 'nähmlich': ['nämlich'],
           'Addresse': ['Adresse'], 'Brieff': ['Brief', 'Briefe'], 'vieleicht': ['vielleicht']},
}
SPELL_TEXT = {
    'en': ('Possible spelling mistake found.', 'Spelling mistake', 'Possible spelling mistake', 'Possible Typo'),
    'de': ('Möglicher Tippfehler gefunden.', 'Rechtschreibfehler', 'Möglicher Rechtschreibfehler', 'Mögliche Tippfehler'),
}
REPEAT_TEXT = {
    'en': ('ENGLISH_WORD_REPEAT_RULE', 'Possible typo: you repeated a word', 'Word repetition', 'Word repetition (e.g. \'will will\')', 'Miscellaneous'),
    'de': ('GERMAN_WORD_REPEAT_RULE', 'Möglicher Tippfehler: ein Wort wird wiederholt', 'Wortwiederholung', 'Wortwiederholung (z.B. \'ich ich\')', 'Sonstiges'),
}
REPEAT_ALLOWED = {'had', 'that', 'die', 'das', 'der'}
GERMAN_HINTS = {'und', 'der', 'die', 'das', 'ich', 'nicht', 'ist', 'mit', 'sie', 'wir', 'ihre', 'ihr',
                'für', 'habe', 'grüße', 'hallo', 'zu', 'vom', 'den', 'dem', 'ein', 'eine', 'auf', 'bitte'}


def spell_rule_id(code):
    base = code.split('-')[0]
    if base == 'de':
        return {'de-AT': 'AUSTRIAN_GERMAN_SPELLER_RULE', 'de-CH': 'SWISS_GERMAN_SPELLER_RULE'}.get(code, 'GERMAN_SPELLER_RULE')
    return 'MORFOLOGIK_RULE_' + code.upper().replace('-', '_')


def lt_detect(text, variants):
    words = re.findall(r'\w+', text.lower())
    de = sum(1 for w in words if w in GERMAN_HINTS)
    base = 'de' if de >= 2 or (words and de / len(words) >= 0.2) else 'en'
    for v in variants:
        if v.split('-')[0] == base and v in LT_LANGUAGES:
            return v
    return LT_DEFAULT_VARIANT[base]


def match_of(full_interp, offset, length, message, short, replacements, rule, sentence):
    start = max(0, offset - 40)
    end = min(len(full_interp), offset + length + 40)
    ctx = full_interp[start:end]
    ctx_off = offset - start
    if start > 0:
        ctx, ctx_off = '...' + ctx, ctx_off + 3
    if end < len(full_interp):
        ctx += '...'
    return {
        'message': message,
        'shortMessage': short,
        'replacements': [{'value': r} for r in replacements],
        'offset': offset,
        'length': length,
        'context': {'text': ctx, 'offset': ctx_off, 'length': length},
        'sentence': sentence,
        'type': {'typeName': 'UnknownWord' if rule['issueType'] == 'misspelling' else 'Other'},
        'rule': rule,
        'ignoreForIncompleteSentence': False,
        'contextForSureMatch': 0,
    }


def lt_check_part(text, at, code, picky, full_interp):
    """Matches in one text part; `at` is where the part starts in the full string."""
    base = code.split('-')[0]
    out = []
    has_variant = '-' in code
    if base in SPELLING and has_variant:
        msg, short, desc, cat = SPELL_TEXT[base]
        rule = {'id': spell_rule_id(code), 'description': desc, 'issueType': 'misspelling',
                'category': {'id': 'TYPOS', 'name': cat}}
        for m in re.finditer(r'\w+', text):
            word = m.group(0)
            reps = SPELLING[base].get(word) or SPELLING[base].get(word.lower())
            if not reps:
                continue
            if word[:1].isupper():
                reps = [r[:1].upper() + r[1:] for r in reps]
            out.append(match_of(full_interp, at + m.start(), len(word), msg, short, reps, dict(rule), text))
    if base in REPEAT_TEXT:
        rid, msg, short, desc, cat = REPEAT_TEXT[base]
        for m in re.finditer(r'\b(\w+)(\s+)(\1)\b', text, re.IGNORECASE):
            if m.group(1).lower() in REPEAT_ALLOWED:
                continue
            rule = {'id': rid, 'description': desc, 'issueType': 'duplication', 'category': {'id': 'MISC', 'name': cat}}
            out.append(match_of(full_interp, at + m.start(), m.end() - m.start(), msg, short, [m.group(1)], rule, text))
    if base == 'en':
        for m in re.finditer(r'\bvery unique\b', text, re.IGNORECASE):
            rule = {'id': 'VERY_UNIQUE', 'description': 'very unique (unique)', 'issueType': 'style',
                    'category': {'id': 'REDUNDANCY', 'name': 'Redundant Phrases'}}
            rep = 'Unique' if m.group(0)[0].isupper() else 'unique'
            out.append(match_of(full_interp, at + m.start(), m.end() - m.start(),
                                '"Unique" means one of a kind, so it takes no intensifier. Consider using just "unique".',
                                'Redundant phrase', [rep], rule, text))
        if picky:
            for m in re.finditer(r'\bin order to\b', text, re.IGNORECASE):
                rule = {'id': 'IN_ORDER_TO', 'description': 'in order to (to)', 'issueType': 'style',
                        'category': {'id': 'STYLE', 'name': 'Style'}}
                rep = 'To' if m.group(0)[0].isupper() else 'to'
                out.append(match_of(full_interp, at + m.start(), m.end() - m.start(),
                                    'Consider shortening this phrase to just "to".', 'Wordiness', [rep], rule, text))
    for m in re.finditer(r'(?<=\S) {2,}(?=\S)', text):
        rule = {'id': 'WHITESPACE_RULE', 'description': 'Whitespace repetition (bad formatting)',
                'issueType': 'whitespace', 'category': {'id': 'TYPOGRAPHY', 'name': 'Typography'}}
        out.append(match_of(full_interp, at + m.start(), m.end() - m.start(),
                            'Possible typo: you repeated a whitespace', '', [' '], rule, text))
    return out


def lt_check(params):
    """(status, body) for POST /v2/check."""
    if 'text' not in params and 'data' not in params:
        return 400, "Error: Missing 'text' or 'data' parameter"
    language = params.get('language', '')
    if not language:
        return 400, "Error: Missing 'language' parameter"
    variants = [v.strip() for v in params.get('preferredVariants', '').split(',') if v.strip()]
    if variants and language != 'auto':
        return 400, "Error: You can specify 'preferredVariants' only when 'language=auto'"
    if language != 'auto' and language not in LT_LANGUAGES:
        return 400, (f"Error: '{language}' is not a language code known to LanguageTool. "
                     f"Supported language codes are: {', '.join(sorted(LT_LANGUAGES))}.")
    for v in variants:
        if v not in LT_LANGUAGES:
            return 400, f"Error: '{v}' is not a language code known to LanguageTool."
    # parts: (text or None, string in the offsets, interpreted string)
    parts = []
    if 'data' in params:
        try:
            annotation = json.loads(params['data'])['annotation']
        except (ValueError, KeyError, TypeError):
            return 400, "Error: Invalid 'data' parameter, expected JSON like {\"annotation\":[{\"text\":\"...\"}]}"
        for a in annotation:
            if not isinstance(a, dict):
                return 400, "Error: Invalid 'data' parameter"
            if isinstance(a.get('text'), str):
                parts.append((a['text'], a['text'], a['text']))
            elif isinstance(a.get('markup'), str):
                interp = a.get('interpretAs', '')
                parts.append((None, a['markup'], interp if isinstance(interp, str) else ''))
            else:
                return 400, "Error: Invalid 'data' parameter, every entry needs 'text' or 'markup'"
    else:
        parts.append((params['text'], params['text'], params['text']))
    full = ''.join(p[1] for p in parts)
    # The context uses the markup-sized string with markup shown as spaces.
    full_ctx = ''.join(p[1] if p[0] is not None else ' ' * len(p[1]) for p in parts)
    plain = ''.join(p[2] for p in parts)
    detected = lt_detect(plain, variants)
    code = detected if language == 'auto' else language
    disabled_rules = {r.strip() for r in params.get('disabledRules', '').split(',') if r.strip()}
    disabled_cats = {c.strip().upper() for c in params.get('disabledCategories', '').split(',') if c.strip()}
    picky = params.get('level') == 'picky'
    matches = []
    at = 0
    for text, markup, _ in parts:
        if text is not None:
            matches += lt_check_part(text, at, code, picky, full_ctx)
        at += len(markup)
    matches = [m for m in matches if m['rule']['id'] not in disabled_rules and m['rule']['category']['id'] not in disabled_cats]
    matches.sort(key=lambda m: (m['offset'], m['length']))
    detected_name = LT_LANGUAGES.get(detected, detected)
    return 200, {
        'software': {'name': 'LanguageTool', 'version': '6.6', 'buildDate': '2025-03-27 10:13:25 +0000',
                     'apiVersion': 1, 'premium': False, 'premiumHint': '', 'status': ''},
        'warnings': {'incompleteResults': False},
        'language': {
            'name': LT_LANGUAGES.get(code, code),
            'code': code,
            'detectedLanguage': {'name': detected_name, 'code': detected, 'confidence': 0.93, 'source': 'ngram+prefLang'},
        },
        'matches': matches,
        'sentenceRanges': [[0, len(full)]],
        'extendedSentenceRanges': [{'from': 0, 'to': len(full), 'detectedLanguages': [{'language': detected.split('-')[0], 'rate': 1.0}]}],
    }


def lt_languages():
    out = []
    for code, name in LT_LANGUAGES.items():
        base = code.split('-')[0]
        out.append({'name': name, 'code': base, 'longCode': code})
    return out


# --------------------------------------------------------------------------
# LibreTranslate
# --------------------------------------------------------------------------

LIBRE_LANGS = {'en': 'English', 'de': 'German', 'fr': 'French', 'es': 'Spanish', 'sv': 'Swedish',
               'it': 'Italian', 'nl': 'Dutch', 'pt': 'Portuguese', 'pl': 'Polish'}

# Known sentences into English. Longest phrases are replaced first.
LIBRE_TO_EN = {
    'de': {
        'Sehr geehrte Damen und Herren,': 'Dear Sir or Madam,',
        'Vielen Dank für Ihre Nachricht.': 'Thank you for your message.',
        'Die Rechnung für Oktober finden Sie im Anhang.': 'You will find the invoice for October attached.',
        'Können wir das Treffen auf Donnerstag verschieben?': 'Can we move the meeting to Thursday?',
        'kurze Rückfrage zu Ihrem Angebot vom Montag.': 'a quick question about your offer from Monday.',
        'Mit freundlichen Grüßen': 'Kind regards',
        'Viele Grüße': 'Best regards',
        'Hallo,': 'Hello,',
    },
    'fr': {
        'Merci pour votre message.': 'Thank you for your message.',
        "Vous trouverez ci-joint la facture du mois d'octobre.": 'Please find attached the invoice for October.',
        'Pouvons-nous déplacer la réunion à jeudi ?': 'Can we move the meeting to Thursday?',
        'Pouvons-nous déplacer la réunion à jeudi?': 'Can we move the meeting to Thursday?',
        'Cordialement': 'Kind regards',
        'Bonjour,': 'Hello,',
    },
    'es': {
        'Gracias por su mensaje.': 'Thank you for your message.',
        'Adjunto le envío la factura de octubre.': 'Attached is the invoice for October.',
        '¿Podemos cambiar la reunión al jueves?': 'Can we move the meeting to Thursday?',
        'Saludos cordiales': 'Kind regards',
        'Hola,': 'Hello,',
    },
    'sv': {
        'Tack för ditt meddelande.': 'Thank you for your message.',
        'Fakturan för oktober finns i bilagan.': 'The invoice for October is in the attachment.',
        'Kan vi flytta mötet till torsdag?': 'Can we move the meeting to Thursday?',
        'Med vänliga hälsningar': 'Kind regards',
        'Hej,': 'Hello,',
    },
}
LIBRE_WORDS = {
    'en': {'the', 'and', 'you', 'that', 'with', 'for', 'this', 'have', 'are', 'thank', 'your', 'can', 'we', 'is'},
    'de': {'der', 'die', 'und', 'das', 'ist', 'nicht', 'mit', 'sie', 'ein', 'ihre', 'für', 'wir', 'zu', 'vom', 'grüße', 'hallo', 'im'},
    'fr': {'les', 'des', 'une', 'est', 'pour', 'que', 'vous', 'dans', 'avec', 'pas', 'la', 'le', 'votre', 'merci', 'nous', 'du'},
    'es': {'que', 'los', 'una', 'por', 'con', 'para', 'como', 'pero', 'el', 'la', 'su', 'gracias', 'le', 'de', 'al'},
    'sv': {'och', 'att', 'det', 'som', 'för', 'med', 'inte', 'den', 'till', 'har', 'tack', 'ditt', 'vi', 'finns', 'kan'},
    'it': {'che', 'non', 'per', 'una', 'sono', 'con', 'come', 'questo', 'grazie', 'il'},
    'nl': {'het', 'een', 'van', 'dat', 'niet', 'met', 'voor', 'aan', 'zijn', 'bedankt'},
    'pt': {'não', 'uma', 'com', 'para', 'mais', 'você', 'está', 'obrigado', 'seu'},
    'pl': {'nie', 'jest', 'się', 'ale', 'oraz', 'tego', 'jak', 'dla', 'dziękuję'},
}


def libre_detect(text):
    words = re.findall(r'\w+', text.lower())
    if not words:
        return [{'confidence': 0.0, 'language': 'en'}]
    scores = {lang: sum(1 for w in words if w in vocab) for lang, vocab in LIBRE_WORDS.items()}
    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], list(LIBRE_WORDS).index(kv[0])))
    out = []
    for lang, score in ranked:
        if score == 0:
            continue
        out.append({'confidence': round(min(99.0, 100.0 * score / len(words) * 2 + 40), 1), 'language': lang})
    return out or [{'confidence': 10.0, 'language': 'en'}]


def libre_translate_one(text, source, target):
    detected = None
    if source == 'auto':
        best = libre_detect(text)[0]
        detected = best
        source = best['language']
    if source == target:
        return text, detected
    table = LIBRE_TO_EN.get(source) if target == 'en' else None
    if table:
        out = text
        hit = False
        for phrase in sorted(table, key=len, reverse=True):
            if phrase in out:
                out = out.replace(phrase, table[phrase])
                hit = True
        if hit:
            return out, detected
    return f'[{target}] {text}', detected


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

IMMICH_ROOTS = {'server', 'users', 'albums', 'search', 'assets', 'timeline', 'auth'}


class Handler(BaseHTTPRequestHandler):
    server_version = 'BulwarkRigMocks/1.0'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        pass

    # ---- helpers -------------------------------------------------------

    def send(self, status, body=b'', ctype='application/json', headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self._status = status
        self.send_response(status)
        if body or status not in (204, 304):
            self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def read_body(self):
        if 'chunked' in (self.headers.get('Transfer-Encoding') or '').lower():
            data = bytearray()
            while True:
                size = int(self.rfile.readline().split(b';')[0].strip() or b'0', 16)
                if size == 0:
                    self.rfile.readline()
                    break
                data += self.rfile.read(size)
                self.rfile.readline()
            return bytes(data)
        length = int(self.headers.get('Content-Length') or 0)
        return self.rfile.read(length) if length else b''

    def form_or_json(self):
        ctype = (self.headers.get('Content-Type') or '').lower()
        text = self.body.decode('utf-8', 'replace')
        if 'json' in ctype or text.lstrip().startswith(('{', '[')):
            try:
                data = json.loads(text) if text.strip() else {}
                return data if isinstance(data, dict) else None
            except ValueError:
                return None
        if 'multipart/form-data' in ctype:
            fields = parse_multipart(self.body, self.headers.get('Content-Type')) or {}
            return {k: v for k, v in fields.items() if isinstance(v, str)}
        return {k: v[-1] for k, v in parse_qs(text, keep_blank_values=True).items()}

    def bearer(self):
        auth = self.headers.get('Authorization') or ''
        return auth[7:].strip() if auth.lower().startswith('bearer ') else None

    # ---- dispatch ------------------------------------------------------

    def handle_any(self):
        self._status = 0
        url = urlparse(self.path)
        self.query = {k: v[-1] for k, v in parse_qs(url.query, keep_blank_values=True).items()}
        self.body = self.read_body() if self.command in ('POST', 'PUT', 'PATCH', 'DELETE') else b''
        path = url.path
        try:
            self.route(path)
        except Exception as err:  # keep the mock alive and say what broke
            if not self._status:
                self.send(500, {'error': f'mock error: {type(err).__name__}: {err}'})
        finally:
            headers = {k: ('<redacted>' if k.lower() in SECRET_HEADERS else v) for k, v in self.headers.items()}
            with LOCK:
                REQUESTS.append({'method': self.command, 'path': self.path, 'status': self._status,
                                 'headers': headers, 'bodyBytes': len(self.body)})

    def route(self, path):
        if self.command == 'OPTIONS':
            return self.send(204, b'', headers={'Allow': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
                                                'Access-Control-Allow-Origin': '*',
                                                'Access-Control-Allow-Headers': '*',
                                                'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'})
        if path == '/health':
            return self.send(200, {'status': 'ok', 'services': ['immich', 'papra', 'languagetool', 'libretranslate']})
        if path == '/__reset' and self.command == 'POST':
            reset_state()
            return self.send(200, {'status': 'reset'})
        if path == '/__requests' and self.command == 'GET':
            with LOCK:
                return self.send(200, list(REQUESTS))
        for prefix, fn in (('/immich', self.immich), ('/papra', self.papra),
                           ('/languagetool', self.languagetool), ('/libretranslate', self.libretranslate)):
            if path == prefix or path.startswith(prefix + '/'):
                return fn(path[len(prefix):] or '/')
        # Fallbacks without a prefix, for a server URL that lost its path.
        if path.startswith('/api/organizations') or path == '/api/health':
            return self.papra(path)
        if path.startswith('/api/') and path.split('/')[2] in IMMICH_ROOTS:
            return self.immich(path)
        if path.startswith('/v2/'):
            return self.languagetool(path)
        return self.send(404, {'error': f'no mock route for {self.command} {path}'})

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = do_HEAD = handle_any

    # ---- Immich --------------------------------------------------------

    def immich_error(self, status, message, error):
        return self.send(status, {'message': message, 'error': error, 'statusCode': status,
                                  'correlationId': 'mockcorrelation0001'})

    def immich(self, path):
        if not path.startswith('/api/'):
            if path in ('/', ''):
                return self.send(200, '<!doctype html><title>Immich</title><p>Immich mock</p>', 'text/html; charset=utf-8')
            return self.send(404, '<!doctype html><title>Not found</title>', 'text/html; charset=utf-8')
        path = path[4:]
        m = self.command
        # Unauthenticated server routes.
        if path == '/server/ping' and m == 'GET':
            return self.send(200, {'res': 'pong'})
        if path == '/server/version' and m == 'GET':
            return self.send(200, {'major': 2, 'minor': 3, 'patch': 1})
        if path == '/server/features' and m == 'GET':
            return self.send(200, {'smartSearch': True, 'facialRecognition': False, 'duplicateDetection': True,
                                   'map': False, 'reverseGeocoding': False, 'importFaces': False, 'sidecar': True,
                                   'search': True, 'trash': True, 'oauth': False, 'oauthAutoLaunch': False,
                                   'passwordLogin': True, 'configFile': False, 'email': False, 'ocr': False})
        key = self.headers.get('x-api-key') or self.bearer()
        if not key:
            return self.immich_error(401, 'Authentication required', 'Unauthorized')
        if key != IMMICH_KEY:
            return self.immich_error(401, 'Invalid API key', 'Unauthorized')

        if path == '/users/me' and m == 'GET':
            return self.send(200, IMMICH_USER)
        if path == '/albums' and m == 'GET':
            shared = self.query.get('shared') == 'true'
            return self.send(200, [self.album_dto(a, with_assets=False) for a in IMMICH_ALBUMS if a[4] == shared])
        am = re.fullmatch(r'/albums/([^/]+)', path)
        if am and m == 'GET':
            album = next((a for a in IMMICH_ALBUMS if a[0] == unquote(am.group(1))), None)
            if not album:
                return self.immich_error(400, 'Not found or no album.read access', 'Bad Request')
            return self.send(200, self.album_dto(album, with_assets=self.query.get('withoutAssets') != 'true'))
        if path in ('/search/metadata', '/search/smart') and m == 'POST':
            return self.immich_search(smart=path.endswith('smart'))
        if path == '/assets' and m == 'POST':
            return self.immich_upload()
        tm = re.fullmatch(r'/assets/([^/]+)(/thumbnail|/original)?', path)
        if tm and m in ('GET', 'HEAD'):
            asset = next((a for a in immich_assets() if a.id == unquote(tm.group(1))), None)
            if not asset:
                return self.immich_error(400, 'Not found or no asset.read access', 'Bad Request')
            if not tm.group(2):
                return self.send(200, asset.dto())
            if tm.group(2) == '/thumbnail':
                size = self.query.get('size', 'thumbnail')
                if size not in ('thumbnail', 'preview', 'fullsize'):
                    return self.immich_error(400, ['size must be one of the following values: fullsize, preview, thumbnail'], 'Bad Request')
                return self.send(200, asset.thumbnail(size), 'image/png',
                                 {'Cache-Control': 'private, max-age=86400, no-transform'})
            return self.send(200, asset.original(), asset.mime,
                             {'Content-Disposition': disposition('attachment', asset.name),
                              'Cache-Control': 'private, max-age=86400, no-transform'})
        return self.immich_error(404, f'Cannot {m} /api{path}', 'Not Found')

    def album_dto(self, album, with_assets):
        aid, name, description, numbers, shared = album
        assets = [a for a in IMMICH_BASE_ASSETS if a.n in numbers]
        dates = sorted(a.taken for a in assets)
        owner = {**IMMICH_USER, 'id': 'b1000000-0000-4000-8000-000000000002', 'email': 'bob@example.org', 'name': 'Bob Example'} if shared else IMMICH_USER
        return {
            'id': aid,
            'albumName': name,
            'description': description,
            'albumThumbnailAssetId': asset_id(numbers[0]),
            'createdAt': '2026-10-01T10:00:00.000Z',
            'updatedAt': '2026-10-12T18:00:00.000Z',
            'ownerId': owner['id'],
            'owner': {k: owner[k] for k in ('id', 'email', 'name', 'profileImagePath', 'avatarColor', 'profileChangedAt')},
            'albumUsers': [],
            'shared': shared,
            'hasSharedLink': False,
            'startDate': dates[0],
            'endDate': dates[-1],
            'assets': [a.dto() for a in assets] if with_assets else [],
            'assetCount': len(assets),
            'isActivityEnabled': True,
            'order': 'desc',
            'lastModifiedAssetTimestamp': dates[-1],
        }

    def immich_search(self, smart):
        try:
            body = json.loads(self.body.decode('utf-8') or '{}')
        except ValueError:
            return self.immich_error(400, 'Unexpected token in JSON', 'Bad Request')
        if not isinstance(body, dict):
            return self.immich_error(400, 'Body must be an object', 'Bad Request')
        page = body.get('page', 1)
        size = body.get('size', 250)
        if not isinstance(page, int) or page < 1:
            return self.immich_error(400, ['page must not be less than 1'], 'Bad Request')
        if not isinstance(size, int) or not 1 <= size <= 1000:
            return self.immich_error(400, ['size must not be greater than 1000', 'size must not be less than 1'], 'Bad Request')
        assets = list(immich_assets())
        album_ids = body.get('albumIds') or []
        if album_ids:
            numbers = {n for a in IMMICH_ALBUMS if a[0] in album_ids for n in a[3]}
            assets = [a for a in assets if a.n in numbers]
        if smart:
            query = str(body.get('query') or '').strip().lower()
            if not query:
                return self.immich_error(400, ['query should not be empty'], 'Bad Request')
            terms = re.findall(r'\w+', query)

            def score(a):
                hay = (a.words + ' ' + a.name).lower()
                return sum(1 for t in terms if t in hay)
            assets = sorted((a for a in assets if score(a) > 0), key=lambda a: a.taken, reverse=True)
            assets.sort(key=score, reverse=True)
        else:
            name = str(body.get('originalFileName') or '').strip().lower()
            if name:
                assets = [a for a in assets if name in a.name.lower()]
            reverse = body.get('order', 'desc') != 'asc'
            assets.sort(key=lambda a: a.taken, reverse=reverse)
        total = len(assets)
        start = (page - 1) * size
        items = assets[start:start + size]
        next_page = str(page + 1) if start + size < total else None
        return self.send(200, {
            'albums': {'total': 0, 'count': 0, 'items': [], 'facets': [], 'nextPage': None},
            'assets': {'total': total, 'count': len(items), 'items': [a.dto() for a in items], 'facets': [], 'nextPage': next_page},
        })

    def immich_upload(self):
        ctype = self.headers.get('Content-Type') or ''
        if 'multipart/form-data' not in ctype.lower():
            return self.immich_error(400, 'Multipart: Boundary not found', 'Bad Request')
        fields = parse_multipart(self.body, ctype)
        if fields is None:
            return self.immich_error(400, 'Multipart: Boundary not found', 'Bad Request')
        file = fields.get('assetData')
        if not isinstance(file, dict):
            return self.immich_error(400, 'assetData is required', 'Bad Request')
        missing = [f for f in ('fileCreatedAt', 'fileModifiedAt') if not isinstance(fields.get(f), str) or not fields[f]]
        if missing:
            return self.immich_error(400, [f'{f} must be a Date instance' for f in missing], 'Bad Request')
        name = fields.get('filename') if isinstance(fields.get('filename'), str) and fields['filename'] else file['filename']
        mime = (file['type'] or 'application/octet-stream').split(';')[0].strip().lower()
        if not re.match(r'^(image|video)/', mime):
            return self.immich_error(400, f'Unsupported file type {mime}', 'Bad Request')
        digest = hashlib.sha1(file['data']).digest()
        with LOCK:
            for a in immich_assets():
                if hashlib.sha1(a.original()).digest() == digest:
                    return self.send(200, {'id': a.id, 'status': 'duplicate'})
            n = STATE['immich_next']
            STATE['immich_next'] += 1
            asset = ImmichAsset(n, name, fields['fileCreatedAt'], 'solid', '#9aa0a6', '#9aa0a6', '',
                                data=file['data'], mime=mime, uploaded=True)
            STATE['immich_uploads'].append(asset)
        return self.send(201, {'id': asset.id, 'status': 'created'})

    # ---- Papra ---------------------------------------------------------

    def papra_error(self, status, code, message):
        return self.send(status, {'error': {'message': message, 'code': code}})

    def papra(self, path):
        if path == '/api/health' and self.command == 'GET':
            return self.send(200, {'isEverythingOk': True, 'checks': {'database': {'isHealthy': True, 'name': 'database'}}})
        if path == '/api/config' and self.command == 'GET':
            return self.send(200, {'config': {'auth': {'isRegistrationEnabled': False}}})
        if not path.startswith('/api/'):
            if path in ('/', ''):
                return self.send(200, '<!doctype html><title>Papra</title><p>Papra mock</p>', 'text/html; charset=utf-8')
            return self.send(404, '<!doctype html><title>Not found</title>', 'text/html; charset=utf-8')
        path = path[4:]
        token = self.bearer()
        if token != PAPRA_TOKEN:
            return self.papra_error(401, 'auth.unauthorized', 'Unauthorized')
        m = self.command
        if path == '/users/me' and m == 'GET':
            return self.send(200, {'user': {'id': PAPRA_USER_ID, 'email': 'alice@example.org', 'name': 'Alice Example',
                                            'createdAt': '2026-02-01T08:00:00.000Z', 'updatedAt': '2026-02-01T08:00:00.000Z'}})
        if path == '/organizations' and m == 'GET':
            return self.send(200, {'organizations': PAPRA_ORGS})
        om = re.fullmatch(r'/organizations/([^/]+)(/.*)?', path)
        if not om:
            return self.papra_error(404, 'route.not_found', 'Route not found')
        org = next((o for o in PAPRA_ORGS if o['id'] == unquote(om.group(1))), None)
        if not org:
            return self.papra_error(403, 'user.not_in_organization', 'User not in organization')
        rest = om.group(2) or ''
        if rest == '' and m == 'GET':
            return self.send(200, {'organization': org})
        if rest in ('/documents', '/documents/search') and m == 'GET':
            return self.papra_list(org['id'])
        if rest == '/documents' and m == 'POST':
            return self.papra_upload(org['id'])
        if rest == '/tags' and m == 'GET':
            return self.send(200, {'tags': list(PAPRA_TAGS.values())})
        dm = re.fullmatch(r'/documents/([^/]+)(/file)?', rest)
        if dm and m in ('GET', 'HEAD'):
            doc = next((d for d in papra_docs() if d['id'] == unquote(dm.group(1)) and d['organizationId'] == org['id']), None)
            if not doc:
                return self.papra_error(404, 'document.not_found', 'Document not found')
            if dm.group(2):
                return self.send(200, doc['_data'], 'application/octet-stream',
                                 {'Content-Disposition': disposition('inline', doc['name'])})
            return self.send(200, {'document': self.papra_dto(doc)})
        return self.papra_error(404, 'route.not_found', 'Route not found')

    @staticmethod
    def papra_dto(doc):
        return {k: v for k, v in doc.items() if not k.startswith('_')}

    def papra_list(self, org_id):
        try:
            page_index = int(self.query.get('pageIndex', '0'))
            page_size = int(self.query.get('pageSize', '100'))
        except ValueError:
            return self.papra_error(400, 'server.invalid_request.query', 'Invalid query parameters')
        if page_index < 0 or not 1 <= page_size <= 100:
            return self.papra_error(400, 'server.invalid_request.query', 'Invalid query parameters')
        docs = [d for d in papra_docs() if d['organizationId'] == org_id]
        query = (self.query.get('searchQuery') or '').strip().lower()
        if query:
            terms = query.split()
            docs = [d for d in docs if all(t in (d['name'] + ' ' + d['content']).lower() for t in terms)]
        docs.sort(key=lambda d: d['createdAt'], reverse=True)
        total = len(docs)
        page = docs[page_index * page_size:(page_index + 1) * page_size]
        return self.send(200, {'documents': [self.papra_dto(d) for d in page], 'documentsCount': total})

    def papra_upload(self, org_id):
        ctype = self.headers.get('Content-Type') or ''
        fields = parse_multipart(self.body, ctype) if 'multipart/form-data' in ctype.lower() else None
        file = (fields or {}).get('file')
        if not isinstance(file, dict):
            return self.papra_error(400, 'document.no_file', 'No file provided, please upload a file using the "file" key.')
        data = file['data']
        sha = hashlib.sha256(data).hexdigest()
        mime = (file['type'] or 'application/octet-stream').split(';')[0].strip()
        with LOCK:
            if any(d['originalSha256Hash'] == sha and d['organizationId'] == org_id for d in papra_docs()):
                return self.papra_error(409, 'document.already_exists', 'Document already exists')
            n = STATE['papra_next']
            STATE['papra_next'] += 1
            content = data.decode('utf-8', 'replace') if mime.startswith('text/') else ''
            created = f'2026-10-14T12:{(n - 100) // 60 % 60:02d}:{(n - 100) % 60:02d}.000Z'
            doc = papra_doc(n, org_id, file['filename'] or 'document', created, [], content, data, mime)
            STATE['papra_uploads'].append(doc)
        return self.send(200, {'document': self.papra_dto(doc)})

    # ---- LanguageTool --------------------------------------------------

    def languagetool(self, path):
        token = self.bearer()
        if self.headers.get('Authorization') and token != LT_TOKEN:
            return self.send(401, 'Unauthorized: wrong access token', 'text/plain; charset=utf-8')
        if path == '/v2/languages' and self.command == 'GET':
            return self.send(200, lt_languages())
        if path == '/v2/check':
            if self.command == 'GET':
                params = dict(self.query)
            elif self.command == 'POST':
                params = self.form_or_json()
                if params is None:
                    return self.send(400, 'Error: Invalid request body', 'text/plain; charset=utf-8')
            else:
                return self.send(405, 'Error: Method not allowed', 'text/plain; charset=utf-8')
            status, body = lt_check(params)
            if status != 200:
                return self.send(status, body, 'text/plain; charset=utf-8')
            return self.send(200, body)
        if path == '/v2/info' and self.command == 'GET':
            return self.send(200, {'software': {'name': 'LanguageTool', 'version': '6.6', 'apiVersion': 1}})
        return self.send(404, f'Error: Unknown path {path}', 'text/plain; charset=utf-8')

    # ---- LibreTranslate ------------------------------------------------

    def libretranslate(self, path):
        m = self.command
        if path == '/languages' and m == 'GET':
            codes = list(LIBRE_LANGS)
            return self.send(200, [{'code': c, 'name': n, 'targets': codes} for c, n in LIBRE_LANGS.items()])
        if path == '/frontend/settings' and m == 'GET':
            return self.send(200, {'apiKeys': True, 'keyRequired': False, 'charLimit': -1, 'suggestions': False,
                                   'filesTranslation': False, 'language': {'source': {'code': 'auto', 'name': 'Auto Detect'},
                                                                           'target': {'code': 'en', 'name': 'English'}}})
        if path not in ('/translate', '/detect'):
            return self.send(404, {'error': 'Not Found'})
        if m != 'POST':
            return self.send(405, {'error': 'Method Not Allowed'})
        params = self.form_or_json()
        if params is None:
            return self.send(400, {'error': 'Invalid request: unable to parse JSON body'})
        api_key = params.get('api_key')
        if api_key not in (None, '', LIBRE_KEY):
            return self.send(403, {'error': 'Invalid API key'})
        q = params.get('q')
        if q is None or q == '' or q == []:
            return self.send(400, {'error': "Invalid request: missing q parameter"})
        if path == '/detect':
            if not isinstance(q, str):
                return self.send(400, {'error': 'Invalid request: q must be a string'})
            return self.send(200, libre_detect(q))
        source = str(params.get('source') or '').strip().lower()
        target = str(params.get('target') or '').strip().lower()
        if not source:
            return self.send(400, {'error': 'Invalid request: missing source parameter'})
        if not target:
            return self.send(400, {'error': 'Invalid request: missing target parameter'})
        if source != 'auto' and source not in LIBRE_LANGS:
            return self.send(400, {'error': f'{source} is not supported'})
        if target not in LIBRE_LANGS:
            return self.send(400, {'error': f'{target} is not supported'})
        texts = q if isinstance(q, list) else [q]
        if not all(isinstance(t, str) for t in texts):
            return self.send(400, {'error': 'Invalid request: q must be a string or a list of strings'})
        results = [libre_translate_one(t, source, target) for t in texts]
        out = {'translatedText': [r[0] for r in results] if isinstance(q, list) else results[0][0]}
        if source == 'auto':
            out['detectedLanguage'] = [r[1] for r in results] if isinstance(q, list) else results[0][1]
        return self.send(200, out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--host', default='0.0.0.0')
    ap.add_argument('--port', type=int, default=18098)
    args = ap.parse_args()
    # Build the images up front so the first thumbnail request is fast.
    for a in IMMICH_BASE_ASSETS:
        a.original()
        a.thumbnail('thumbnail')
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    print(f'app mocks listening on {args.host}:{args.port}', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
