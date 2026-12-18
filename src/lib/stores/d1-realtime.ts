/**
 * D1 realtime store — fallback used when Firebase is not configured.
 *
 * Keeps the same surface as FirebaseRealtimeStore so the container can
 * swap between them without any call-site changes. Never touches
 * node:sqlite or the filesystem.
 */

export interface LiveMessage {
  id: string;
  roomId: string;
  senderHash: string;
  body: string;
  createdAt: number;
}

export class D1RealtimeStore {
  constructor(private db: D1Database) {}

  async appendMessage(message: LiveMessage): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO live_messages (id, room_id, sender_hash, body, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(message.id, message.roomId, message.senderHash, message.body, message.createdAt)
      .run();
  }

  async listMessages(roomId: string, limit = 200): Promise<LiveMessage[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM live_messages
           WHERE room_id = ?
           ORDER BY created_at ASC
           LIMIT ?`,
      )
      .bind(roomId, limit)
      .all();
    return (res.results ?? []).map((r: any) => ({
      id: r.id,
      roomId: r.room_id,
      senderHash: r.sender_hash,
      body: r.body,
      createdAt: Number(r.created_at),
    }));
  }

  async setTyping(
    roomId: string,
    sessionHash: string,
    isTyping: boolean,
    now: number,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO typing_state (room_id, session_hash, is_typing, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(room_id, session_hash)
         DO UPDATE SET is_typing = excluded.is_typing, updated_at = excluded.updated_at`,
      )
      .bind(roomId, sessionHash, isTyping ? 1 : 0, now)
      .run();
  }

  async getTyping(
    roomId: string,
  ): Promise<Record<string, { isTyping: boolean; updatedAt: number }>> {
    const res = await this.db
      .prepare(
        "SELECT session_hash, is_typing, updated_at FROM typing_state WHERE room_id = ?",
      )
      .bind(roomId)
      .all();
    const out: Record<string, { isTyping: boolean; updatedAt: number }> = {};
    for (const row of (res.results ?? []) as any[]) {
      out[row.session_hash] = {
        isTyping: Boolean(row.is_typing),
        updatedAt: Number(row.updated_at),
      };
    }
    return out;
  }

  async clearRoom(roomId: string): Promise<void> {
    await this.db.batch([
      this.db.prepare("DELETE FROM live_messages WHERE room_id = ?").bind(roomId),
      this.db.prepare("DELETE FROM typing_state WHERE room_id = ?").bind(roomId),
    ]);
  }
}
