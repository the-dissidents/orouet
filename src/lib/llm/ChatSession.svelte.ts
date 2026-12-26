import { MessageWithMetadata, SerializedChatSession } from './ChatSchema';

export { MessageWithMetadata, SerializedChatSession };

export class ChatSession {
    title = $state<string>('');
    messages = $state<MessageWithMetadata[]>([]);

    serialize(): SerializedChatSession {
        return {
            title: this.title,
            messages: this.messages,
        };
    }

    static deserialize(s: SerializedChatSession) {
        const session = new ChatSession();
        session.title = s.title;
        session.messages = s.messages;
        return session;
    }
}
