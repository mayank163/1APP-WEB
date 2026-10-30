import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import PrivateRoute from './PrivateRoute';
jest.mock('../context/AuthContext', () => ({ AuthContext: require('react').createContext() }));
function renderRoute(auth) {
  return render(<AuthContext.Provider value={auth}><MemoryRouter initialEntries={['/technician']}><Routes>
    <Route path="/technician" element={<PrivateRoute roles={['technician']}><p>Technician workspace</p></PrivateRoute>} />
    <Route path="/login" element={<p>Login page</p>} />
  </Routes></MemoryRouter></AuthContext.Provider>);
}
test('anonymous visitors are redirected to login', () => {
  renderRoute({ loading: false, isAuthenticated: false }); expect(screen.getByText('Login page')).toBeInTheDocument();
});
test('customers cannot open technician dashboard', () => {
  renderRoute({ loading: false, isAuthenticated: true, user: { role: 'user' } }); expect(screen.getByText('Access denied')).toBeInTheDocument();
});
test('technicians can open their dashboard', () => {
  renderRoute({ loading: false, isAuthenticated: true, user: { role: 'technician' } }); expect(screen.getByText('Technician workspace')).toBeInTheDocument();
});
