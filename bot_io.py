"""Manual import from a dedicated Telegram bot. Never serialize the token."""
import asyncio
import base64
import secrets
import json
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from telethon import TelegramClient, errors, utils
from telethon.sessions import MemorySession



class BotError(ValueError):
    pass


class Bot:
    def __init__(self, token, chat, *, mode='events', api_id=None, api_hash=None):
        if not isinstance(token, str) or not re.fullmatch(r'\d+:[\w-]{20,100}', token, re.ASCII):
            raise BotError('Проверьте токен от @BotFather.')
        if not isinstance(chat, str) or not re.fullmatch(r'-\d{1,20}|@[a-zA-Z0-9_]{4,32}', chat):
            raise BotError('Укажите @имя группы/канала или числовой ID со знаком минус.')
        self._session = None
        if mode == 'roster':
            if not isinstance(api_id, str) or not re.fullmatch(r'[1-9][0-9]{0,9}', api_id) or int(api_id) > 2147483647:
                raise BotError('Введите числовой API ID с my.telegram.org.')
            if not isinstance(api_hash, str) or not re.fullmatch(r'[a-fA-F0-9]{32}', api_hash):
                raise BotError('Введите API Hash с my.telegram.org (32 символа).')
            self._api_id, self._api_hash = int(api_id), api_hash
            self._session = MemorySession()
        elif mode != 'events':
            raise BotError('Выберите способ импорта участников.')
        self._token = token
        me = self.call('getMe')
        if mode == 'events' and self.call('getWebhookInfo')['url']:
            raise BotError('Бот использует webhook. Создайте отдельного бота для SYSAT.')
        group = self.call('getChat', chat_id=chat)
        self.channel = group['type'] == 'channel'
        if self.channel and mode != 'roster':
            raise BotError('Для импорта подписчиков канала задайте API_ID и API_HASH в Vercel и повторите деплой.')
        if group['type'] not in ('group', 'supergroup', 'channel'):
            raise BotError('Выберите группу или канал, а не личный чат.')
        self.uid = me['id']
        self.chat = group['id']
        self.title = group['title']
        self.name = me['username']
        self.key = f"bot-{me['id']}-{self.chat}"

    def call(self, method, *, media=None, **payload):
        url = f'https://api.telegram.org/bot{self._token}/{method}'
        if media is None:
            data, content_type = json.dumps(payload).encode(), 'application/json'
        else:
            field, extension, mime = (('animation', 'gif', 'image/gif') if method == 'sendAnimation'
                                      else ('photo', 'jpg', 'image/jpeg'))
            boundary = secrets.token_hex(24)
            content_type = 'multipart/form-data; boundary=' + boundary
            fields = ''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'
                             for key, value in payload.items())
            header = (fields + f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; '
                      f'filename="prize.{extension}"\r\nContent-Type: {mime}\r\n\r\n')
            data = header.encode() + media + f'\r\n--{boundary}--\r\n'.encode()
        req = Request(url, data, {'Content-Type': content_type})
        try:
            with urlopen(req, timeout=12) as response:
                return json.load(response)['result']
        except HTTPError as exc:
            message = {401: 'Неверный токен.', 409: 'Бот уже занят другим приложением.',
                       429: 'Лимит Telegram. Повторите позже.'}.get(exc.code)
            raise BotError(message or 'Проверьте ID группы или канала и права бота.') from None
        except (OSError, ValueError, KeyError):
            raise ValueError('Нет ответа Telegram. Проверьте подключение.') from None

    def _admin(self):
        member = self.call('getChatMember', chat_id=self.chat, user_id=self.uid)
        if member['status'] != 'administrator':
            raise BotError('Назначьте бота администратором группы или канала.')
        return member

    def send(self, body, picture=None):
        if self.channel and not self._admin().get('can_post_messages'):
            raise BotError('Дайте боту право публиковать сообщения в канале.')
        if picture:
            if not isinstance(picture, str):
                raise BotError('Выберите фото приза заново.')
            header, _, encoded = picture.partition(',')
            if header == 'data:image/gif;base64':
                method, signatures = 'sendAnimation', (b'GIF87a', b'GIF89a')
            elif header == 'data:image/jpeg;base64':
                method, signatures = 'sendPhoto', (b'\xff\xd8\xff',)
            else:
                raise BotError('Выберите фото приза заново.')
            if len(body) > 1024:
                raise BotError('Сократите подпись к фото до 1024 символов.')
            try:
                media = base64.b64decode(encoded, validate=True)
            except ValueError:
                raise BotError('Не удалось прочитать фото приза.') from None
            if method == 'sendAnimation' and len(media) > 2 * 1024 * 1024:
                raise BotError('Выберите GIF до 2 МБ.')
            if not media.startswith(signatures):
                raise BotError('Выберите фото приза заново.')
            return self.call(method, media=media, chat_id=self.chat, caption=body)
        self.call('sendMessage', chat_id=self.chat, text=body, link_preview_options={'is_disabled': True})

    async def _users(self, tg):
        await tg.connect()
        me = await tg.sign_in(bot_token=self._token)
        if not me.bot or me.id != self.uid:
            raise BotError('Не удалось подтвердить бота.')
        users = {str(u.id): u async for u in tg.iter_participants(self.chat)
                 if not u.bot and not u.deleted}
        if not users:
            raise BotError('Telegram не вернул участников. Проверьте права бота на просмотр списка.')
        return users

    async def _participants(self):
        # Only the bot's own in-memory authorization. Never open the account importer's session.
        tg = TelegramClient(self._session, self._api_id, self._api_hash, receive_updates=False,
                            flood_sleep_threshold=0, connection_retries=1, request_retries=1)
        try:
            users = await asyncio.wait_for(self._users(tg), timeout=90)
            members = {uid: dict(id=uid, name=utils.get_display_name(user).strip() or 'Участник ' + uid,
                                 handle=user.username or '', photo='') for uid, user in users.items()}
            return dict(members=list(members.values()))
        finally:
            await tg.disconnect()

    async def _roster(self):
        try:
            return await self._participants()
        except BotError:
            raise
        except errors.FloodWaitError as exc:
            raise BotError(f'Лимит Telegram. Повторите через {exc.seconds} с.') from None
        except errors.ApiIdInvalidError:
            raise BotError('Проверьте API ID и API Hash на my.telegram.org.') from None
        except (errors.ChatAdminRequiredError, errors.ChannelPrivateError, ValueError):
            raise BotError('Список недоступен. Проверьте ID группы или канала и права бота.') from None
        except (OSError, asyncio.TimeoutError):
            raise BotError('Нет соединения с Telegram. Повторите импорт позже.') from None
        except Exception:
            raise BotError('Не удалось загрузить список через MTProto. Проверьте данные бота и приложения.') from None

    def sync(self):
        admin = self._admin()
        if self._session is not None:
            return dict(id=self.key, name=self.title, bot=self.name, chat=str(self.chat),
                        mode='roster', channel=self.channel,
                        canPost=not self.channel or bool(admin.get('can_post_messages')),
                        **asyncio.run(self._roster()))
        return dict(id=self.key, name=self.title, bot=self.name, chat=str(self.chat),
                    mode='events', members=[])

    def events(self, offset, members):
        known = {m['id']: m for m in members}
        batch = self.call('getUpdates', offset=offset, limit=100, timeout=0,
                          allowed_updates=['message', 'chat_member'])
        for event in batch:
            self.apply(known, event)
            offset = event['update_id'] + 1
        return dict(members=list(known.values()), offset=offset, more=len(batch) == 100)

    def apply(self, known, event):
        def update(user, present=True):
            if not user or user.get('is_bot'):
                return
            uid = str(user['id'])
            if not present:
                known.pop(uid, None)
                return
            name = (user['first_name'] + ' ' + user.get('last_name', '')).strip()
            known[uid] = dict(id=uid, name=name, handle=user.get('username', ''),
                              photo='')

        msg = event.get('message')
        change = event.get('chat_member')
        if msg and msg['chat']['id'] == self.chat:
            if not msg.get('sender_chat') and not msg.get('new_chat_members') and not msg.get('left_chat_member'):
                update(msg.get('from'))
            for user in msg.get('new_chat_members', []):
                update(user)
            update(msg.get('left_chat_member'), False)
        if change and change['chat']['id'] == self.chat:
            member = change['new_chat_member']
            update(member['user'], member['status'] not in ('left', 'kicked') and member.get('is_member', True))
