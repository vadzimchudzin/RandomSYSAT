import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from bot_io import Bot, BotError


class ChannelTests(unittest.TestCase):
    def setUp(self):
        self.chat = dict(id=-1001234567890, type='channel', title='Channel')
        self.admin = dict(status='administrator', can_post_messages=True)
        responses = dict(getMe=dict(id=7, username='tester'), getChat=self.chat,
                         getChatMember=self.admin, getWebhookInfo=dict(url=''), sendMessage={})
        call = patch.object(Bot, 'call', side_effect=lambda method, **kw: responses[method])
        self.call = call.start()
        self.addCleanup(call.stop)

    def bot(self, target='@publicname', mode='roster'):
        return Bot('7:' + 'x' * 30, target, mode=mode, api_id='1', api_hash='a' * 32)

    @patch('bot_io.TelegramClient')
    def test_public_and_private(self, client):
        tg = client.return_value
        tg.connect = AsyncMock()
        tg.disconnect = AsyncMock()
        tg.sign_in = AsyncMock(return_value=SimpleNamespace(bot=True, id=7))
        tg.iter_participants.return_value.__aiter__.return_value = [
            SimpleNamespace(id=1, bot=False, deleted=False, username='user'),
            SimpleNamespace(id=2, bot=True), SimpleNamespace(id=3, bot=False, deleted=True)]
        for target in ('@publicname', str(self.chat['id'])):
            bot = self.bot(target)
            data = bot.sync()
            self.call.assert_any_call('getChat', chat_id=target)
            tg.iter_participants.assert_called_with(self.chat['id'])
            self.assertTrue(data['channel'] and data['canPost'])
            self.assertEqual([m['id'] for m in data['members']], ['1'])
            bot.send('winner')
            self.call.assert_called_with('sendMessage', chat_id=self.chat['id'], text='winner',
                                         link_preview_options={'is_disabled': True})

    @patch.object(Bot, '_roster', return_value=dict(members=[]))
    def test_permissions(self, roster):
        bot = self.bot()
        self.admin['can_post_messages'] = False
        self.assertFalse(bot.sync()['canPost'])
        with self.assertRaisesRegex(BotError, 'публиковать'):
            bot.send('winner')
        self.admin['status'] = 'member'
        with self.assertRaisesRegex(BotError, 'администратором'):
            bot.sync()
        roster.assert_awaited_once()

    def test_channel_requires_roster(self):
        with self.assertRaisesRegex(BotError, 'API_ID'):
            self.bot(mode='events')

    def test_chat_types(self):
        self.chat['type'] = 'private'
        with self.assertRaisesRegex(BotError, 'личный чат'):
            self.bot()
        for kind in ('group', 'supergroup'):
            self.chat['type'] = kind
            self.assertEqual(self.bot(mode='events').sync()['mode'], 'events')


class PhotoTests(unittest.TestCase):
    @patch('bot_io.urlopen')
    def test_photo_upload(self, request):
        from email.parser import BytesParser
        from io import BytesIO
        bot = Bot.__new__(Bot)
        bot.channel, bot.chat, bot._token = False, -42, 'test'
        request.return_value.__enter__.return_value = BytesIO(b'{"result":{}}')
        photo = 'data:image/jpeg;base64,/9j/2Q=='
        bot.send('Приз 🏆', photo)
        req = request.call_args.args[0]
        self.assertTrue(req.full_url.endswith('/sendPhoto'))
        message = BytesParser().parsebytes(b'Content-Type: ' + req.get_header('Content-type').encode()
                                           + b'\r\n\r\n' + req.data)
        parts = {part.get_param('name', header='content-disposition'): part.get_payload(decode=True)
                 for part in message.get_payload()}
        self.assertEqual(parts, dict(chat_id=b'-42', caption='Приз 🏆'.encode(), photo=b'\xff\xd8\xff\xd9'))
        for body, picture in [('x' * 1025, photo), ('winner', 'bad')]:
            with self.assertRaises(BotError):
                bot.send(body, picture)
        request.assert_called_once()

    @patch('bot_io.urlopen')
    def test_gif_animation(self, request):
        import base64
        from io import BytesIO
        bot = Bot.__new__(Bot)
        bot.channel, bot.chat, bot._token = False, -42, 'test'
        request.return_value.__enter__.return_value = BytesIO(b'{"result":{}}')
        gif = bytes.fromhex('47494638396101000100800000000000ffffff'
                            '21f904000a0000002c0000000001000100000202440100'
                            '21f904000a0000002c00000000010001000002024c01003b')
        bot.send('Победитель', 'data:image/gif;base64,' + base64.b64encode(gif).decode())
        req = request.call_args.args[0]
        self.assertTrue(req.full_url.endswith('/sendAnimation'))
        self.assertIn(b'name="animation"; filename="prize.gif"', req.data)
        self.assertIn(b'Content-Type: image/gif\r\n\r\n' + gif, req.data)
        self.assertIn('Победитель'.encode(), req.data)
        with self.assertRaises(BotError):
            bot.send('winner', 'data:image/gif;base64,/9j/2Q==')
        request.assert_called_once()
