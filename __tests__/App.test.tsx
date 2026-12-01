import 'react-native';
import React from 'react';
import { expect, it, jest } from '@jest/globals';
import { act, create } from 'react-test-renderer';
import App from '../src/App';
import Navigator from '../src/navigation/Navigator';

jest.mock('../src/navigation/Navigator', () => () => null);
jest.mock('../src/contexts/Contexts', () => ({ children }) => children);
jest.mock('react-native-root-siblings', () => ({
  RootSiblingParent: ({ children }) => children,
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }) => children,
}));

it('mounts the navigator through the app root', async () => {
  let app: ReturnType<typeof create>;
  await act(async () => {
    app = create(<App />);
  });
  expect(app.root.findByType(Navigator)).toBeDefined();
  await act(async () => app.unmount());
});
