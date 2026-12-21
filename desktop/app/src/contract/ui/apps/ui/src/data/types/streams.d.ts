export interface StreamAlignment {
    readonly state: 'reference' | 'estimated' | 'unknown';
    readonly offsetMs: number;
    readonly confidence: number | null;
}
export interface StreamPlayback {
    readonly url: string;
    readonly mimeType: string;
}
export interface Stream {
    readonly id: string;
    readonly sourceId: string;
    readonly sourceName: string;
    readonly quality: string;
    readonly edition?: string;
    readonly alignment: StreamAlignment;
    readonly durationMs: number | null;
    readonly playback: StreamPlayback | null;
}
