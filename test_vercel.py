import os
import unittest
from unittest.mock import patch
from api.telegram import app


class TelegramTests(unittest.TestCase):
    def setUp(self):
        self.http = app.test_client()
        self.auth = {'Authorization': 'Bearer ' + b'test'.hex()}

    @patch.dict(os.environ, {}, clear=True)
    def test_disabled(self):
        self.assertEqual(self.http.post('/api/telegram', json={}).status_code, 503)

    @patch.dict(os.environ, dict(SYSAT_PASSWORD='test', BOT_TOKEN='dummy', BOT_CHAT='-1'), clear=True)
    @patch('api.telegram.Bot')
    def test_bot(self, ctor):
        def post(**data):
            return self.http.post('/api/telegram', headers=self.auth, json=data)
        self.assertEqual(self.http.post('/api/telegram', json={}).status_code, 403)
        ctor.assert_not_called()
        client = ctor.return_value
        client.key = 'bot-1'
        client.sync.return_value = dict(id=client.key)
        client.events.return_value = dict(offset=8, members=[])
        self.assertEqual(post(action='sync').json['offset'], 8)
        self.assertEqual(post(action='send', group={'id': 'other'}, body='x').status_code, 409)
        client.send.assert_not_called()
        self.assertEqual(post(action='send', group={'id': client.key}, body='x').status_code, 200)
        client.send.assert_called_once_with('x')
