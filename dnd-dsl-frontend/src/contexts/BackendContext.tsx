import { createContext, useRef } from 'react';

export const BackendContext = createContext<any>(null);
// The backend runs on the computer that served the page, which is not "localhost" on another device.
export const BackendURL = `http://${window.location.hostname}:3000`

export function BackendContextNode({ children }: { children: React.ReactNode }) {

    return (
        <BackendContext.Provider value={{BackendURL}}>
            {children}
        </BackendContext.Provider>
    );
}