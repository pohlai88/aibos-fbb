export interface Distributor {
    publish(channel: string, payload: unknown): Promise<void>;
    subscribe(channel: string, onMessage: (payload: unknown) => void): Promise<void>;
}

let globalDistributor: Distributor | null = null;

export function setDistributor(d: Distributor) {
    globalDistributor = d;
}

export function getDistributor(): Distributor | null {
    return globalDistributor;
}


