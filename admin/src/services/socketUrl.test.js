import { resolveSocketUrl } from './socketUrl';

test('local development uses its configured socket server', () => {
    expect(resolveSocketUrl({ REACT_APP_SOCKET_URL: 'http://localhost:5001' }, 'http://localhost:3000')).toBe('http://localhost:5001');
});

test('live builds ignore a local socket override and use the API origin', () => {
    expect(resolveSocketUrl({ REACT_APP_SOCKET_URL: 'http://localhost:5001', REACT_APP_API_URL: 'https://api.example.com/api' }, 'https://app.example.com')).toBe('https://api.example.com');
});

test('explicit live socket overrides take precedence', () => {
    expect(resolveSocketUrl({ REACT_APP_SOCKET_URL: 'https://chat.example.com', REACT_APP_API_URL: 'https://api.example.com/api' }, 'https://app.example.com')).toBe('https://chat.example.com');
});

test('HTTPS pages connect securely and omit the REST namespace', () => {
    expect(resolveSocketUrl({ REACT_APP_API_URL: 'http://api.example.com/api/' }, 'https://app.example.com')).toBe('https://api.example.com');
});

test('relative API addresses use the current origin', () => {
    expect(resolveSocketUrl({ REACT_APP_API_URL: '/api' }, 'https://app.example.com')).toBe('https://app.example.com');
});

test('missing or unusable configuration falls back to the current origin', () => {
    expect(resolveSocketUrl({}, 'https://app.example.com')).toBe('https://app.example.com');
    expect(resolveSocketUrl({ REACT_APP_SOCKET_URL: 'http://127.0.0.1:5001', REACT_APP_API_URL: 'http://localhost:5001/api' }, 'https://app.example.com')).toBe('https://app.example.com');
});
