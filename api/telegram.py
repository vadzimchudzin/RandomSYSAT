import os
import secrets
from flask import Flask, jsonify, request
from bot_io import Bot
from shared_profile import profile

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 4_000_000


@app.post('/api/telegram')
def telegram():
    password = os.getenv('SYSAT_PASSWORD', '')
    token, chat = os.getenv('BOT_TOKEN'), os.getenv('BOT_CHAT')
    if not password or not token or not chat:
        return jsonify(error='Настройте SYSAT_PASSWORD, BOT_TOKEN и BOT_CHAT в Vercel и повторите деплой.'), 503
    if not secrets.compare_digest(request.headers.get('Authorization', ''), 'Bearer ' + password.encode().hex()):
        return jsonify(error='Неверный пароль ведущего.'), 403
    data = request.get_json()
    if not isinstance(data, dict) or data.get('action') not in ('sync', 'send', 'profile', 'save', 'deliver'):
        return jsonify(error='Неверная команда.'), 400
    try:
        mode = 'roster' if os.getenv('API_ID') or os.getenv('API_HASH') else 'events'
        def make_bot():
            return Bot(token, chat, mode=mode, api_id=os.getenv('API_ID'), api_hash=os.getenv('API_HASH'))
        if data['action'] in ('profile', 'save', 'deliver'):
            return profile(data, token, chat, make_bot)
        bot = make_bot()
        previous = data.get('group') or {}
        if data['action'] == 'send':
            if previous.get('id') != bot.key or not isinstance(data.get('body'), str):
                return jsonify(error='Обновите группу.'), 409
            if data.get('picture'):
                bot.send(data['body'], data['picture'])
            else:
                bot.send(data['body'])
            return jsonify(ok=True)
        group = bot.sync()
        if mode == 'events':
            if previous.get('id') != bot.key or previous.get('mode') != mode:
                previous = {}
            group.update(bot.events(previous.get('offset', 0), previous.get('members', [])))
        return jsonify(group)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
