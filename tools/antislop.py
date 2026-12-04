#!/usr/bin/env python3
"""Dependency-free, conservative JavaScript antislop checks; no source in diagnostics."""
import argparse
from dataclasses import dataclass
import fnmatch
import json
from pathlib import Path
import re
import sys


@dataclass
class Token:
    kind: str
    value: str
    start: int
    end: int


def lex(source):
    """Keep offsets while separating comments/literals from executable tokens."""
    tokens, comments = [], []
    i = 0
    while i < len(source):
        start = i
        char = source[i]
        if char.isspace():
            i += 1
            continue
        if source.startswith('//', i) or (i == 0 and source.startswith('#!', i)):
            end = source.find('\n', i)
            i = len(source) if end < 0 else end
            comments.append(Token('comment', source[start + 2:i], start, i))
            continue
        if source.startswith('/*', i):
            end = source.find('*/', i + 2)
            i = len(source) if end < 0 else end + 2
            comments.append(Token('comment', source[start + 2:i - 2], start, i))
            continue
        if char in "'\"`":
            i += 1
            while i < len(source):
                if source[i] == '\\':
                    i += 2
                elif source[i] == char:
                    i += 1
                    break
                else:
                    i += 1
            tokens.append(Token('template' if char == '`' else 'string', source[start:i], start, i))
            continue
        previous = tokens[-1].value if tokens else ''
        regex_position = not tokens or previous in ('=', '(', '[', '{', ':', ',', ';', '!', '?', '=>', 'return', 'throw', '&&', '||', '??')
        if char == '/' and regex_position:
            i += 1
            in_class = False
            while i < len(source) and source[i] != '\n':
                if source[i] == '\\':
                    i += 2
                    continue
                if source[i] == '[':
                    in_class = True
                elif source[i] == ']':
                    in_class = False
                elif source[i] == '/' and not in_class:
                    i += 1
                    while i < len(source) and source[i].isalpha():
                        i += 1
                    break
                i += 1
            tokens.append(Token('regex', source[start:i], start, i))
            continue
        match = re.match(r'[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|=>|===|!==|==|!=|\+\+|--|&&|\|\||\?\?|\?\.|[^\s]', source[i:])
        i += len(match[0])
        tokens.append(Token('code', match[0], start, i))
    return tokens, comments


def load_config(path=None):
    return json.loads(Path(path or Path(__file__).with_suffix('.json')).read_text())


def analyze(source, filename, config):
    rules = config['rules']
    tokens, comments = lex(source)
    findings = []
    ignored = set()
    for comment in comments:
        if re.search(config['ignore'], comment.value):
            first = source.count('\n', 0, comment.start) + 1
            last = source.count('\n', 0, comment.end) + 1
            ignored.update(range(first, last + 1))
            line_start = source.rfind('\n', 0, comment.start) + 1
            if not source[line_start:comment.start].strip():
                ignored.add(last + 1)
    if any(re.search(config['generated'], source[c.start:c.end]) for c in comments):
        return findings

    def emit(rule, offset, kind=None):
        line = source.count('\n', 0, offset) + 1
        if line in ignored:
            return
        message = ('kind=' + kind) if kind else rules[rule]['message']
        item = dict(file=filename, line=line, rule=rule, severity=rules[rule]['severity'], message=message)
        if item not in findings:
            findings.append(item)

    for comment in comments:
        if re.search(config['license'], comment.value):
            continue
        content_offset = comment.start + 2
        for raw in comment.value.splitlines(keepends=True):
            text = re.sub(r'^\s*\* ?', '', raw).strip()
            for name, rule in rules.items():
                if 'pattern' in rule and re.search(rule['pattern'], text):
                    emit(name, content_offset)
            following = source[comment.end:].splitlines()
            next_code = next((line.strip() for line in following if line.strip()), '')
            for prose, code in rules['obvious-comment']['pairs']:
                match = re.fullmatch(prose, text)
                if match and re.search(code.format(*(re.escape(x) for x in match.groups())), next_code):
                    emit('obvious-comment', content_offset)
            content_offset += len(raw)

    pairs = {}
    stack = []
    for i, token in enumerate(tokens):
        if token.kind != 'code':
            continue
        if token.value in ('(', '[', '{'):
            stack.append(i)
        elif token.value in (')', ']', '}') and stack:
            opening = stack[-1]
            if tokens[opening].value == {')': '(', ']': '[', '}': '{'}[token.value]:
                stack.pop()
                pairs[opening] = i
                pairs[i] = opening

    def joined(start, end):
        return ' '.join(token.value for token in tokens[start:end])

    def is_function(i):
        if i < 1:
            return False
        if tokens[i - 1].value == '=>':
            return True
        if tokens[i - 1].value != ')' or i - 1 not in pairs:
            return False
        opening = pairs[i - 1]
        before = tokens[opening - 1].value if opening else ''
        return before not in ('if', 'for', 'while', 'switch', 'catch', 'with') and bool(re.fullmatch(r'[\w$]+', before))

    def handler(index):
        for opening in sorted((start for start, end in pairs.items()
                               if start < index < end and tokens[start].value == '('), reverse=True):
            method = tokens[opening - 1].value if opening else ''
            callbacks = rules['silent-fallback']['callbacks']
            if opening < 2 or tokens[opening - 2].value not in ('.', '?.') or method not in callbacks:
                continue
            argument = 0
            j = opening + 1
            while j < index:
                if tokens[j].value == ',':
                    argument += 1
                if j in pairs and pairs[j] > j:
                    j = pairs[j]
                j += 1
            if argument != callbacks[method]:
                return False
            if method in rules['silent-fallback']['event_methods']:
                event = tokens[opening + 1]
                return event.kind == 'string' and bool(re.fullmatch(rules['silent-fallback']['event'], event.value[1:-1]))
            return True
        return False

    for i, token in enumerate(tokens):
        if token.value != '{' or token.kind != 'code' or i not in pairs:
            continue
        end = pairs[i]
        body = joined(i + 1, end)
        previous = tokens[i - 1].value if i else ''
        catch = previous == 'catch' or (previous == ')' and i - 1 in pairs and pairs[i - 1] > 0 and tokens[pairs[i - 1] - 1].value == 'catch')
        rejection = is_function(i) and handler(i)
        if catch or rejection:
            if not body:
                emit('empty-catch', token.start)
            elif re.fullmatch(rules['silent-fallback']['body'], body):
                emit('silent-fallback', token.start)
        elif is_function(i):
            if re.fullmatch(rules['stub-body']['body'], body):
                emit('stub-body', token.start)
            for literal in tokens[i + 1:end]:
                if literal.kind in ('string', 'template') and re.search(rules['stub-body']['literal'], literal.value):
                    emit('stub-body', literal.start)
        # Only statements after an unconditional terminator at this block's top level.
        j = i + 1
        at_statement = True
        while j < end:
            current = tokens[j]
            if current.value in rules['dead-code']['terminators'] and at_statement:
                k = j + 1
                while k < end and tokens[k].value != ';':
                    if k in pairs and pairs[k] > k:
                        k = pairs[k]
                    k += 1
                if k + 1 < end:
                    emit('dead-code', tokens[k + 1].start)
                break
            if j in pairs and pairs[j] > j:
                j = pairs[j]
                at_statement = tokens[j].value == '}'
            else:
                at_statement = current.value == ';'
            j += 1

    for i, token in enumerate(tokens):
        if token.kind == 'code' and token.value in ('if', 'while') and i + 1 in pairs:
            closing = pairs[i + 1]
            if re.fullmatch(rules['dead-code']['condition'], joined(i + 2, closing)):
                emit('dead-code', token.start)
        if token.kind == 'code' and token.value == '=>' and i + 1 < len(tokens) and handler(i):
            end = i + 2
            if end < len(tokens) and tokens[end].value == '(' and end in pairs:
                end = pairs[end] + 1
            expression = joined(i + 1, end)
            if re.fullmatch(rules['silent-fallback']['expression'], expression) or re.fullmatch(rules['silent-fallback']['body'], expression + ';'):
                emit('silent-fallback', token.start)
        if token.kind not in ('string', 'template'):
            continue
        literal = token.value[1:-1]
        context = joined(max(0, i - 5), i)
        if re.fullmatch(rules['generic-error']['literal'], literal) and re.search(rules['generic-error']['context'], context):
            emit('generic-error', token.start)
        secret = rules['hardcoded-secret']
        kind = None
        for item in secret['kinds']:
            if re.search(item['pattern'], literal):
                kind = item['kind']
                break
        if i >= 2 and tokens[i - 1].value in ('=', ':'):
            key = tokens[i - 2].value.strip("'\"")
            if re.fullmatch(secret['keys'], key) and len(literal) >= secret['min_length'] and not (token.kind == 'template' and '${' in literal):
                kind = kind or 'credential-assignment'
        if kind:
            emit('hardcoded-secret', token.start, kind)
    return sorted(findings, key=lambda x: (x['file'], x['line'], x['rule']))


def scan(path, config):
    path = Path(path)
    if not path.exists() or path.is_symlink():
        raise ValueError('Scan path must exist and must not be a symlink')
    root = path if path.is_dir() else path.parent
    findings = []

    def excluded(relative):
        return any(fnmatch.fnmatch(relative, pattern) for pattern in config['exclude'])

    def files(directory):
        for item in sorted(directory.iterdir()):
            relative = item.relative_to(root).as_posix()
            if item.is_symlink() or excluded(relative) or excluded(relative + '/'):
                continue
            if item.is_dir():
                yield from files(item)
            elif item.suffix in config['extensions']:
                yield item

    for file in files(path) if path.is_dir() else [path]:
        relative = file.relative_to(root).as_posix()
        if file.suffix in config['extensions'] and not excluded(relative):
            findings.extend(analyze(file.read_text(encoding='utf-8'), relative, config))
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    parser.add_argument('--json', action='store_true', help='Emit JSON; diagnostics never contain source snippets')
    parser.add_argument('--config', type=Path, help='Override the single rule data file')
    args = parser.parse_args()
    try:
        findings = scan(args.path, load_config(args.config))
    except (OSError, ValueError, KeyError, re.error):
        print('antislop: unable to read scan path or rule configuration', file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(findings, indent=2))
    else:
        for item in findings:
            print('{file}:{line}:{rule}:{message}'.format(**item))
    return int(any(item['severity'] == 'error' for item in findings))


if __name__ == '__main__':
    sys.exit(main())
