import type { UserDto } from '@orbit/contracts';
import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Flex, Form, Input, Typography, theme as antdTheme } from 'antd';
import { useState } from 'react';

import { api, errorMessage } from '../api';
import { navigate } from '../router';

interface LoginValues {
  email: string;
  password: string;
}

export function LoginPage({ onLogin }: { onLogin: (user: UserDto) => void }) {
  const { token } = antdTheme.useToken();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(values: LoginValues): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const { user } = await api.login(values.email, values.password);
      navigate('/projects');
      onLogin(user);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Flex align="center" justify="center" style={{ minHeight: '100dvh', padding: token.padding, background: token.colorBgLayout }}>
      <Card style={{ width: 'min(440px, 100%)' }}>
        <Typography.Text strong style={{ color: token.colorPrimary, fontSize: token.fontSizeHeading5 }}>
          Orbit
        </Typography.Text>
        <Typography.Title level={1} style={{ fontSize: 28, marginTop: token.marginXS }}>
          Sign in to the factory
        </Typography.Title>
        <Typography.Paragraph type="secondary">Stories in, reviewed changes out. Nothing merges without a human approval.</Typography.Paragraph>
        <Form<LoginValues> layout="vertical" onFinish={(values) => void submit(values)} requiredMark={false}>
          <Form.Item
            label="Email"
            name="email"
            rules={[
              { required: true, message: 'Enter your email.' },
              { type: 'email', message: 'Enter a valid email address.' },
            ]}
          >
            <Input prefix={<MailOutlined />} type="email" autoComplete="username" maxLength={320} />
          </Form.Item>
          <Form.Item label="Password" name="password" rules={[{ required: true, message: 'Enter your password.' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" maxLength={1024} />
          </Form.Item>
          {error && <Alert type="error" showIcon title={error} style={{ marginBottom: token.margin }} />}
          <Button type="primary" htmlType="submit" loading={pending} block>
            Sign in
          </Button>
        </Form>
      </Card>
    </Flex>
  );
}
