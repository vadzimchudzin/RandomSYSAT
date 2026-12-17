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
