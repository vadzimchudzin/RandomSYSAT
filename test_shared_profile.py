import os
import unittest
from unittest.mock import Mock, patch

from api.telegram import app
from shared_profile import deliver, read, save, Conflict


class SharedProfileTests(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.data = {}
        self.db.hget.side_effect = lambda key, field: self.data.get(field)
        tx = self.db.pipeline.return_value.__enter__ = Mock()
        self.db.pipeline.return_value.__exit__ = Mock(return_value=False)
        tx.return_value.hget = self.db.hget
        tx.return_value.hset.side_effect = lambda key, mapping: self.data.update(mapping)
        self.snapshot = {'group': {'id': 'bot-7--42', 'members': []}, 'state': {
            'revision': 0, 'rounds': ['Prize'], 'selected': [], 'seconds': 4,
            'history': [{'id': '1', 'due': 0, 'status': 'pending', 'body': 'Winner'}]}}
        self.bot = Mock(key='bot-7--42')
        save(self.db, 'profile', self.snapshot, 0)

    def test_stale_write_rejected(self):
        with self.assertRaises(Conflict):
            save(self.db, 'profile', self.snapshot, 0)
        self.assertEqual(read(self.db, 'profile')['state']['revision'], 1)

    def test_duplicate_request_during_send(self):
        def send(body):
            deliver(self.db, 'profile', lambda: self.bot)
        self.bot.send.side_effect = send
        deliver(self.db, 'profile', lambda: self.bot)
        deliver(self.db, 'profile', lambda: self.bot)
        self.bot.send.assert_called_once_with('Winner')
        self.assertEqual(read(self.db, 'profile')['state']['history'][0]['status'], 'sent')

    def test_uncertain_send_not_repeated(self):
        self.bot.send.side_effect = ValueError('Нет ответа Telegram')
        for _ in range(2):
            deliver(self.db, 'profile', lambda: self.bot)
        self.bot.send.assert_called_once()
        result = read(self.db, 'profile')['state']['history'][0]
        self.assertEqual(result['status'], 'unknown')
        self.assertEqual(result['error'], 'Нет ответа Telegram')

    @patch.dict(os.environ, dict(SYSAT_PASSWORD='abc', BOT_TOKEN='7:demo', BOT_CHAT='-42',
                                 REDIS_URL='redis://localhost'), clear=True)
    @patch('shared_profile.database')
    def test_authenticated_profile(self, database):
        database.return_value = self.db
        client = app.test_client()
        url = '/api/telegram'
        for action in ('save', 'profile', 'deliver'):
            self.assertEqual(client.post(url, json=dict(action=action)).status_code, 403)
        database.assert_not_called()
        auth = {'Authorization': 'Bearer ' + b'abc'.hex()}
        result = client.post(url, headers=auth, json=dict(action='profile'))
        self.assertEqual(result.json['snapshot'], self.snapshot)
        self.db.hget.assert_called_with('sysat:v1:7:-42', 'snapshot')

    @patch.dict(os.environ, {'SYS_REDIS_URL': 'redis://localhost'}, clear=True)
    @patch('shared_profile.database')
    def test_prefixed_redis_url(self, database):
        from shared_profile import profile
        database.return_value = self.db
        profile({'action': 'profile'}, '7:demo', '-42', Mock())
        database.assert_called_once_with('redis://localhost')
        with patch.dict(os.environ, REDIS_URL='redis://primary'):
            profile({'action': 'profile'}, '7:demo', '-42', Mock())
        database.assert_called_with('redis://primary')

    def test_photo_delivery(self):
        state = self.snapshot['state']
        state['pictures'] = ['first', 'second']
        state['history'][0]['pictureIndex'] = 0
        save(self.db, 'profile', self.snapshot, 1)
        deliver(self.db, 'profile', lambda: self.bot)
        deliver(self.db, 'profile', lambda: self.bot)
        self.bot.send.assert_called_once_with('Winner', 'first')
