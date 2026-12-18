"""One versioned draw per configured Telegram destination."""
import json
import os
import time
from functools import lru_cache

from redis import Redis, WatchError
from redis.exceptions import RedisError


@lru_cache(maxsize=1)
def database(url):
    return Redis.from_url(url, decode_responses=True, socket_timeout=5, socket_connect_timeout=5)


class Conflict(ValueError):
    pass


def read(db, key, revision=None):
    if revision is not None and db.hget(key, 'revision') == str(revision):
        return None
    raw = db.hget(key, 'snapshot')
    return json.loads(raw) if raw else None


def save(db, key, snapshot, expected):
    state = snapshot['state']
    state['revision'] = expected + 1
    raw = json.dumps(snapshot, ensure_ascii=False, separators=(',', ':'))
    if len(raw.encode()) > 3_800_000:
        raise ValueError('Профиль слишком большой. Уменьшите фото призов.')
    try:
        with db.pipeline() as tx:
            tx.watch(key)
            if int(tx.hget(key, 'revision') or 0) != expected:
                raise Conflict('Профиль изменился. Обновите данные перед сохранением.')
            tx.multi()
            tx.hset(key, mapping={'revision': expected + 1, 'snapshot': raw})
            tx.execute()
    except WatchError:
        raise Conflict('Профиль изменился. Повторите действие.') from None
    return expected + 1


def deliver(db, key, make_bot):
    # Claim before sending. A lost response must never trigger an automatic resend.
    for _ in range(4):
        snapshot = read(db, key)
        if not snapshot:
            return
        state = snapshot['state']
        now = time.time()
        item = next((h for h in state['history'] if
                     (h['status'] == 'pending' and h['due'] <= now) or
                     (h['status'] == 'sending' and h['started'] < now - 150)), None)
        if not item:
            return
        stale = item['status'] == 'sending'
        item.update(status='unknown' if stale else 'sending', started=now)
        try:
            save(db, key, snapshot, state['revision'])
            break
        except Conflict:
            continue
    else:
        return
    if stale:
        return
    status, error = 'sent', ''
    try:
        bot = make_bot()
        if bot.key != snapshot['group']['id']:
            raise ValueError('Адресат изменился. Проверьте BOT_CHAT.')
        index = item.get('pictureIndex')
        if index is None:
            bot.send(item['body'])
        else:
            pictures = snapshot['state'].get('pictures', [])
            if type(index) is not int or not 0 <= index < len(pictures) or not pictures[index]:
                raise ValueError('Фото приза недоступно.')
            bot.send(item['body'], pictures[index])
    except ValueError as exc:
        status, error = 'unknown', str(exc)
    for _ in range(5):
        latest = read(db, key)
        state = latest['state']
        entry = next((h for h in state['history'] if h['id'] == item['id']), None)
        if not entry or entry['status'] != 'sending' or entry.get('started') != now:
            return
        entry.update(status=status, error=error)
        try:
            save(db, key, latest, state['revision'])
            return
        except Conflict:
            continue


def profile(data, token, chat, make_bot):
    url = os.getenv('REDIS_URL') or os.getenv('SYS_REDIS_URL')
    if not url:
        if data['action'] == 'profile':
            return {'shared': False}
        return {'error': 'Настройте REDIS_URL.'}, 503
    if not url.startswith(('redis://', 'rediss://')):
        return {'error': 'Проверьте формат REDIS_URL.'}, 503
    key = 'sysat:v1:' + token.split(':')[0] + ':' + chat.lower()
    try:
        try:
            db = database(url)
        except ValueError:
            return {'error': 'Проверьте формат REDIS_URL.'}, 503
        revision = data.get('revision')
        if data['action'] == 'save':
            snapshot = data['snapshot']
            state, group = snapshot['state'], snapshot['group']
            if (type(revision) is not int or revision < 0 or not isinstance(group['members'], list)
                    or not isinstance(state['history'], list) or not isinstance(state['selected'], list)
                    or not 1 <= len(state['rounds']) <= 100 or state['seconds'] not in (4, 8, 12, 20)
                    or not group['id'].startswith('bot-' + token.split(':')[0] + '-')):
                raise ValueError('Неверные данные профиля.')
            return {'revision': save(db, key, snapshot, revision)}
        if data['action'] == 'deliver':
            # An immediate keepalive request covers tabs closed during the animation.
            # Polls from other operators can also claim a due item after interruption.
            if data.get('waitFor'):
                current = read(db, key)
                if current:
                    for item in current['state']['history']:
                        if item['id'] == data['waitFor'] and item['status'] == 'pending':
                            time.sleep(min(22, max(0, item['due'] - time.time())))
                            break
            deliver(db, key, make_bot)
        return {'shared': True, 'snapshot': read(db, key, revision)}
    except Conflict as exc:
        return {'error': str(exc)}, 409
    except (RedisError, OSError):
        return {'error': 'Нет связи с общей базой. Проверьте REDIS_URL.'}, 503
    except (KeyError, TypeError, AttributeError):
        return {'error': 'Неверный формат профиля.'}, 400
