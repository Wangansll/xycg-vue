#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""课表文件解析器（开发版）
输入：--file 路径 [--prompt 提示词] [--llm]
输出：stdout 只输出一份 JSON，供 Node 读取。

结构化文件（CSV/XLSX/ICS）优先确定性解析；TXT 可用 LLM 提示词解析。
LLM 通过 TIMETABLE_LLM_BASE / TIMETABLE_LLM_KEY / TIMETABLE_LLM_MODEL 配置，
不配置也能跑 CSV/XLSX/ICS/TXT 的规则解析。
"""
import argparse
import base64
import csv
import datetime as _dt
import json
import os
import re
import sys
import urllib.request

DEFAULT_WEEKS = list(range(1, 17))
DAY_MAP = {
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7,
    '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7,
}
SLOT_RE = re.compile(r'第?\s*(\d{1,2})\s*(?:[-~至到]\s*(\d{1,2}))?\s*(?:小节|节)')
WEEK_RE = re.compile(r'(\d{1,2})\s*(?:[-~至到]\s*(\d{1,2}))?\s*周')
DAY_RE = re.compile(r'(?:星期|周)\s*([一二三四五六日天1-7])')
TEACHER_RE = re.compile(r'(?:任课教师|教师|老师)\s*[:：]?\s*([^\s,，;；|]{1,20})')
ROOM_RE = re.compile(r'(?:上课地点|地点|教室)\s*[:：]?\s*([^\s,，;；|]{1,30})')
ROOM_FALLBACK_RE = re.compile(r'([\u4e00-\u9fa5A-Za-z0-9]{1,16}(?:楼|馆|室|基地)[A-Za-z0-9\-]{0,12})')
NAME_CUT_RE = re.compile(
    r'(?:任课教师|教师|老师|上课地点|地点|教室|星期|周[一二三四五六日天]|第?\s*\d{1,2}\s*(?:[-~至到]\s*\d{1,2})?\s*(?:小节|节))'
)

LLM_PROMPT = """你是教务课表解析器。把输入内容解析成课程 JSON 数组，只输出 JSON，不要解释。
每个元素字段：
{"n":"课程名","t":"教师","r":"地点","day":1到7的整数（周一=1）,"s":起始大节1到5,"span":占几个大节,"w":"周次，如1-16或11"}
地点保留原文；教师、地点看不出就留空；周次看不出写1-16。"""


def emit(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def clean(value):
    if value is None:
        return ''
    return str(value).replace('\ufeff', '').strip()


def parse_day(value):
    text = clean(value)
    if not text:
        return 1
    m = DAY_RE.search(text)
    if m:
        return DAY_MAP.get(m.group(1), 1)
    if re.fullmatch(r'[1-7]', text):
        return int(text)
    for key, day in DAY_MAP.items():
        if key in text and key not in '1234567':
            return day
    return 1


def parse_slot(value):
    """返回 (起始大节, 跨几个大节)。"""
    text = clean(value)
    m = SLOT_RE.search(text)
    if m:
        a = int(m.group(1))
        b = int(m.group(2) or m.group(1))
        a, b = min(a, b), max(a, b)
        s = max(1, min(5, (a + 1) // 2))
        e = max(1, min(5, (b + 1) // 2))
        return s, max(1, min(6 - s, e - s + 1))
    m = re.search(r'第?\s*([1-5])\s*大节', text)
    if m:
        return int(m.group(1)), 1
    m = re.search(r'第?\s*([1-9])\s*节', text)
    if m:
        return max(1, min(5, (int(m.group(1)) + 1) // 2)), 1
    return 1, 1


def parse_weeks(value):
    text = clean(value)
    if not text:
        return list(DEFAULT_WEEKS)
    odd = '单' in text
    even = '双' in text
    out = []
    for m in WEEK_RE.finditer(text):
        a = int(m.group(1))
        b = int(m.group(2) or m.group(1))
        for i in range(min(a, b), max(a, b) + 1):
            if i < 1 or i > 30:
                continue
            if odd and i % 2 == 0:
                continue
            if even and i % 2 == 1:
                continue
            if i not in out:
                out.append(i)
    if not out and re.fullmatch(r'[0-9,，\-~至到单双]+', text):
        for part in re.split(r'[,，]', text):
            m = re.fullmatch(r'(\d{1,2})\s*(?:[-~至到]\s*(\d{1,2}))?', part.strip())
            if not m:
                continue
            a = int(m.group(1))
            b = int(m.group(2) or m.group(1))
            for i in range(min(a, b), max(a, b) + 1):
                if 1 <= i <= 30:
                    out.append(i)
    return sorted(set(out)) or list(DEFAULT_WEEKS)


def parse_name(text, fallback=''):
    raw = clean(text)
    m = NAME_CUT_RE.search(raw)
    name = raw[:m.start()] if m else raw
    name = re.sub(r'^\s*\d{1,3}\s*[.、)）]\s*', '', name)
    name = re.sub(r'\s+', ' ', name).strip(' -—|')
    return name[:80] or clean(fallback)[:80]


def parse_loose(text, fallback_name=''):
    raw = clean(text)
    if not raw:
        return None
    name = parse_name(raw, fallback_name)
    if not name:
        return None
    # 表头/标题行不要当课程
    if re.fullmatch(r'课程(名称)?|教师|老师|地点|教室|星期|周次|节次', name):
        return None
    teacher = ''
    m = TEACHER_RE.search(raw)
    if m:
        teacher = m.group(1)
    room = ''
    m = ROOM_RE.search(raw)
    if m:
        room = m.group(1)
    else:
        m = ROOM_FALLBACK_RE.search(raw)
        if m:
            room = m.group(1)
    day = parse_day(raw)
    s, span = parse_slot(raw)
    weeks = parse_weeks(raw)
    return {
        'n': name,
        't': teacher,
        'r': room,
        'day': day,
        's': s,
        'span': span,
        'w': weeks,
    }


def normalize_item(item):
    if not isinstance(item, dict):
        return None
    n = clean(item.get('n') or item.get('name') or item.get('course'))
    if not n:
        return None
    s = item.get('s', item.get('slot', 1))
    try:
        s = int(float(s))
    except Exception:
        s = parse_slot(s)[0]
    s = max(1, min(5, s))
    try:
        span = int(float(item.get('span', 1)))
    except Exception:
        span = 1
    span = max(1, min(6 - s, span))
    try:
        day = int(float(item.get('day', 1)))
    except Exception:
        day = parse_day(item.get('day'))
    day = max(1, min(7, day))
    weeks = item.get('w', item.get('weeks'))
    if isinstance(weeks, str):
        weeks = parse_weeks(weeks)
    elif isinstance(weeks, list):
        weeks = sorted(set(int(x) for x in weeks if str(x).isdigit() and 1 <= int(x) <= 30))
    else:
        weeks = list(DEFAULT_WEEKS)
    return {
        'n': n[:80],
        't': clean(item.get('t') or item.get('teacher'))[:40],
        'r': clean(item.get('r') or item.get('room') or item.get('location'))[:60],
        'day': day,
        's': s,
        'span': span,
        'w': weeks or list(DEFAULT_WEEKS),
    }


def is_header_row(row):
    cells = [clean(c).lower() for c in row]
    has_name = any(c in ('课程', '课程名称', '名称', 'course', 'subject') for c in cells)
    has_meta = any(
        c in ('教师', '老师', '任课教师', '地点', '教室', '上课地点', '星期', '周几', '节次', '周次')
        for c in cells
    )
    return has_name and has_meta


def rows_to_courses(rows):
    rows = [[clean(c) for c in row] for row in rows if any(clean(c) for c in row)]
    if not rows:
        return [], []
    header = [c.lower() for c in rows[0]]
    has_header = any(h in ('课程', '课程名称', '名称', 'course', 'subject') for h in header)
    index = {}
    if has_header:
        for i, h in enumerate(header):
            if h in ('课程', '课程名称', '名称', 'course', 'subject'):
                index['n'] = i
            elif h in ('教师', '老师', '任课教师', 'teacher'):
                index['t'] = i
            elif h in ('地点', '教室', '上课地点', 'room', 'location'):
                index['r'] = i
            elif h in ('星期', '周几', 'day', 'weekday'):
                index['day'] = i
            elif h in ('节次', '大节', '起始节', '小节', 'slot', 'period'):
                index['slot'] = i
            elif h in ('跨节', '连上', 'span', 'duration'):
                index['span'] = i
            elif h in ('周次', '周数', 'weeks', 'week'):
                index['w'] = i
    data_rows = rows[1:] if has_header else rows
    data_rows = [row for row in data_rows if not is_header_row(row)]
    out = []
    bad = []
    for row in data_rows:
        try:
            if index:
                n = row[index['n']] if 'n' in index and index['n'] < len(row) else ''
                if not n:
                    bad.append(row[:8])
                    continue
                item = {
                    'n': n,
                    't': row[index['t']] if 't' in index and index['t'] < len(row) else '',
                    'r': row[index['r']] if 'r' in index and index['r'] < len(row) else '',
                    'day': row[index['day']] if 'day' in index and index['day'] < len(row) else '',
                    's': row[index['slot']] if 'slot' in index and index['slot'] < len(row) else '',
                    'span': row[index['span']] if 'span' in index and index['span'] < len(row) else '',
                    'w': row[index['w']] if 'w' in index and index['w'] < len(row) else '',
                }
                item = normalize_item(item)
            else:
                item = parse_loose(' '.join(row))
            if item:
                out.append(item)
            else:
                bad.append(row[:8])
        except Exception:
            bad.append(row[:8])
    return out, bad


def read_csv(path):
    last = None
    for enc in ('utf-8-sig', 'gb18030', 'utf-8'):
        try:
            with open(path, 'r', encoding=enc, newline='') as f:
                return list(csv.reader(f))
        except Exception as e:
            last = e
    raise last


def read_xlsx(path):
    try:
        from openpyxl import load_workbook
    except Exception:
        raise RuntimeError('服务器没有安装 openpyxl，无法解析 XLSX')
    wb = load_workbook(path, read_only=True, data_only=True)
    # 教务导出的课表经常按周分成多个 sheet；只读 active 会只剩第一周。
    all_rows = []
    for ws in wb.worksheets:
        for row in ws.iter_rows(values_only=True):
            all_rows.append(['' if v is None else str(v) for v in row])
    wb.close()
    return all_rows


def read_xls(path):
    try:
        import xlrd
    except Exception:
        raise RuntimeError('服务器没有安装 xlrd，无法解析旧版 XLS')
    wb = xlrd.open_workbook(path)
    all_rows = []
    for sheet_index in range(wb.nsheets):
        ws = wb.sheet_by_index(sheet_index)
        for r in range(ws.nrows):
            all_rows.append([
                '' if ws.cell_value(r, c) is None else str(ws.cell_value(r, c))
                for c in range(ws.ncols)
            ])
    return all_rows


def read_ics(path):
    """简易 ICS：SUMMARY=课程，LOCATION=地点，DESCRIPTION=教师/节次。"""
    text = ''
    for enc in ('utf-8-sig', 'gb18030', 'utf-8'):
        try:
            text = open(path, 'r', encoding=enc).read()
            break
        except Exception:
            continue
    if not text:
        return []
    lines = []
    for line in text.replace('\r\n', '\n').split('\n'):
        if line.startswith(' ') and lines:
            lines[-1] += line[1:]
        else:
            lines.append(line)
    out = []
    cur = None
    for line in lines:
        if line == 'BEGIN:VEVENT':
            cur = {}
        elif line == 'END:VEVENT' and cur is not None:
            summary = clean(cur.get('SUMMARY'))
            if summary:
                desc = clean(cur.get('DESCRIPTION'))
                dtstart = ''
                for key, value in cur.items():
                    if key.startswith('DTSTART'):
                        dtstart = value
                        break
                day = 1
                m = re.search(r'(\d{4})(\d{2})(\d{2})', dtstart)
                if m:
                    try:
                        day = _dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoweekday()
                    except Exception:
                        day = 1
                s, span = parse_slot(desc)
                out.append({
                    'n': summary,
                    't': (TEACHER_RE.search(desc).group(1) if TEACHER_RE.search(desc) else ''),
                    'r': clean(cur.get('LOCATION')) or (ROOM_RE.search(desc).group(1) if ROOM_RE.search(desc) else ''),
                    'day': day,
                    's': s,
                    'span': span,
                    'w': parse_weeks(desc),
                })
            cur = None
        elif cur is not None and ':' in line:
            key, value = line.split(':', 1)
            cur[key.upper()] = value
    return out


def read_text(path):
    last = None
    for enc in ('utf-8-sig', 'gb18030', 'utf-8'):
        try:
            return open(path, 'r', encoding=enc).read()
        except Exception as e:
            last = e
    raise last


def extract_json(text):
    raw = clean(text)
    raw = re.sub(r'^```(?:json)?', '', raw, flags=re.I).strip()
    raw = re.sub(r'```$', '', raw).strip()
    if raw.startswith('['):
        return json.loads(raw)
    start, end = raw.find('['), raw.rfind(']')
    if start >= 0 and end > start:
        return json.loads(raw[start:end + 1])
    # 一行一个 JSON
    out = []
    for line in raw.splitlines():
        line = line.strip().strip(',').strip()
        if not (line.startswith('{') and line.endswith('}')):
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            pass
    return out


def llm_parse(path, prompt):
    base = os.environ.get('TIMETABLE_LLM_BASE', '').rstrip('/')
    key = os.environ.get('TIMETABLE_LLM_KEY', '')
    model = os.environ.get('TIMETABLE_LLM_MODEL', 'deepseek-chat')
    if not base or not key:
        return None
    ext = os.path.splitext(path)[1].lower()
    if ext == '.txt':
        content = read_text(path)[:60000]
        user_content = [{'type': 'text', 'text': prompt + '\n\n输入：\n' + content}]
    elif ext == '.csv':
        content = read_text(path)[:60000]
        user_content = [{'type': 'text', 'text': prompt + '\n\n输入：\n' + content}]
    else:
        return None
    payload = {
        'model': model,
        'messages': [
            {'role': 'system', 'content': '你只输出课表 JSON 数组，不解释。'},
            {'role': 'user', 'content': user_content},
        ],
        'temperature': 0.1,
        'stream': False,
    }
    req = urllib.request.Request(
        base + '/chat/completions',
        data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        body = json.loads(resp.read().decode('utf-8'))
    msg = body.get('choices', [{}])[0].get('message', {}).get('content', '')
    items = extract_json(msg)
    if not isinstance(items, list):
        return None
    out = [normalize_item(x) for x in items]
    return [x for x in out if x]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--file', required=True)
    parser.add_argument('--prompt', default='')
    parser.add_argument('--llm', action='store_true')
    args = parser.parse_args()
    path = os.path.abspath(args.file)
    ext = os.path.splitext(path)[1].lower()
    prompt = args.prompt or LLM_PROMPT
    try:
        if ext not in ('.csv', '.xlsx', '.xls', '.ics', '.txt'):
            emit({'ok': False, 'error': '只支持 CSV/XLSX/XLS/ICS/TXT'})
            return
        list_out, bad = [], []
        parser_name = 'deterministic'
        if ext == '.ics':
            list_out = read_ics(path)
        elif ext in ('.csv', '.xlsx', '.xls'):
            rows = read_xls(path) if ext == '.xls' else (read_xlsx(path) if ext == '.xlsx' else read_csv(path))
            list_out, bad = rows_to_courses(rows)
            # CSV 可选提示词解析；结构化解析失败或显式 --llm 时才让模型兜底
            if ext == '.csv' and (args.llm or os.environ.get('TIMETABLE_LLM_BASE')):
                try:
                    ai = llm_parse(path, prompt)
                    if ai:
                        list_out = ai
                        parser_name = 'llm'
                except Exception as e:
                    bad.append(['LLM: ' + str(e)[:100]])
        elif ext == '.txt':
            text = read_text(path)
            if args.llm or os.environ.get('TIMETABLE_LLM_BASE'):
                try:
                    ai = llm_parse(path, prompt)
                    if ai:
                        list_out = ai
                        parser_name = 'llm'
                except Exception as e:
                    bad.append(['LLM: ' + str(e)[:100]])
            if not list_out:
                lines = [x for x in re.split(r'[\r\n]+', text) if clean(x)]
                for line in lines:
                    item = parse_loose(line)
                    if item:
                        list_out.append(item)
                    else:
                        bad.append([line[:80]])
        if not list_out:
            emit({'ok': False, 'error': '没有识别到课程，检查表头或换用「识别」截图', 'bad': bad[:20]})
            return
        emit({'ok': True, 'list': list_out[:500], 'bad': bad[:20], 'meta': {'parser': parser_name, 'count': len(list_out)}})
    except Exception as e:
        emit({'ok': False, 'error': str(e)[:300]})


if __name__ == '__main__':
    main()
