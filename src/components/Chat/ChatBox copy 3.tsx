"use client";

import { FC, useEffect, useState, useRef } from "react";
import { db, rtdb, storage } from "@/firebaseConfig";
import { ref as rtdbRef, onValue } from "firebase/database";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { auth } from "@/firebaseConfig";

import {
  collection,
  doc,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  setDoc,
  getDoc,
  getDocs
} from "firebase/firestore";
import EmojiPicker, { EmojiClickData } from "emoji-picker-react";
import ThreadChatBox from "./ThreadChatBox";
import { useChatMessages } from "@/hooks/useChatMessages";

interface ChatBoxProps {
  chatWithUserId: string;
  chatWithUsername?: string;
  currentUserId: string;
  isGroup?: boolean;
  groupMembers?: string[];
}

interface Message {
  id: string;
  text: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  timestamp: any;
  imageUrl: string | null;
  reactions?: Record<string, string>;
  to: string;
  readBy?: Record<string, boolean>;
  threadCount?: number;  
}

interface UserProfile {
  id?: string;
  username: string;
  avatar: string;
  onlineStatus?: "online" | "onBreak" | "offline";
}

const emojiReactions = ["👍", "❤️", "😂", "😮", "😢", "😡"];

const emojiMap: Record<string, string> = {
  ":)": "😊",
  ":D": "😄",
  ":(": "☹️",
  ";)": "😉",
  ":P": "😛",
  "<3": "❤️",
  ":O": "😮",
  ":/": "😕",
};

const parseEmojis = (text: string) => {
  let parsed = text;
  Object.keys(emojiMap).forEach((shortcut) => {
    const regex = new RegExp(escapeRegExp(shortcut), "g");
    parsed = parsed.replace(regex, emojiMap[shortcut]);
  });
  return parsed;
};

function escapeRegExp(string: string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ChatBox: FC<ChatBoxProps> = ({
  chatWithUserId,
  currentUserId,
  isGroup = false,
  groupMembers = []
}) => {
  const [message, setMessage] = useState("");
  //const [messages, setMessages] = useState<Message[]>([]);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [currentUserProfile, setCurrentUserProfile] = useState<UserProfile | null>(null);
  const [groupMemberProfiles, setGroupMemberProfiles] = useState<UserProfile[]>([]);
  const [uploading, setUploading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [userStatuses, setUserStatuses] = useState<{ [key: string]: "online" | "onBreak" | "offline" }>({});
  const [showMembers, setShowMembers] = useState(false);
  const memberListRef = useRef<HTMLDivElement>(null);
  const chatBoxRef = useRef<HTMLDivElement>(null);
  //const [unreadCount, setUnreadCount] = useState(0);
  const messageRefs = useRef<{ [key: string]: HTMLDivElement | null }>({});
  const [hoveredMessageId, setHoveredMessageId] = useState<string | null>(null);
  const [modalMessage, setModalMessage] = useState<Message | null>(null);
  const [isHoveringMessageOrPopup, setIsHoveringMessageOrPopup] = useState<string | null>(null);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const { messages, setMessages, unreadCount, setUnreadCount } = useChatMessages({ chatWithUserId, currentUserId, isGroup });



  // const handleEmojiClick = (emojiData: EmojiClickData) => {
  //   setMessage(prev => prev + emojiData.emoji);
  // };

  const handleEmojiClick = (emojiData: EmojiClickData) => {
    const input = document.querySelector<HTMLInputElement>('input[type="text"]');
    if (!input) return;

    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    const newText = message.slice(0, start) + emojiData.emoji + message.slice(end);

    setMessage(newText);

    // Move cursor after the inserted emoji
    setTimeout(() => {
      input.focus();
      input.setSelectionRange(start + emojiData.emoji.length, start + emojiData.emoji.length);
    }, 0);
  };


  const scrollToBottom = () => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });

  // Close emoji picker and member list when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(event.target as Node) &&
        emojiButtonRef.current &&
        !emojiButtonRef.current.contains(event.target as Node)
      ) setShowEmojiPicker(false);

      if (
        memberListRef.current &&
        !memberListRef.current.contains(event.target as Node)
      ) setShowMembers(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Fetch chatWith user or group profile
  useEffect(() => {
    if (isGroup) {
      const groupRef = doc(db, "groups", chatWithUserId);
      const unsubscribe = onSnapshot(groupRef, (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as { name: string; avatar: string };
          setProfile({
            username: data.name,
            avatar: data.avatar || `https://avatars.dicebear.com/api/identicon/${chatWithUserId}.svg`
          });
        }
      });
      return () => unsubscribe();
    }

    const profileRef = doc(db, "users", chatWithUserId);
    const statusRef = rtdbRef(rtdb, `/status/${chatWithUserId}`);

    const unsubscribeProfile = onSnapshot(profileRef, docSnap => {
      if (docSnap.exists()) {
        const data = docSnap.data() as UserProfile;
        setProfile(prev => ({ ...data, onlineStatus: prev?.onlineStatus }));
      }
    });

    const unsubscribeStatus = onValue(statusRef, snap => {
      const status = snap.val() || "offline";
      setProfile(prev => prev ? { ...prev, onlineStatus: status } : { username: "", avatar: "", onlineStatus: status });
    });

    return () => {
      unsubscribeProfile();
      unsubscribeStatus();
    };
  }, [chatWithUserId, isGroup]);

  // Track online/offline status for group members
  useEffect(() => {
    if (!isGroup || !groupMembers.length) return;

    const unsubscribers: (() => void)[] = [];
    groupMembers.forEach((memberId) => {
      const statusRef = rtdbRef(rtdb, `/status/${memberId}`);
      const unsubscribe = onValue(statusRef, (snap) => {
        const status = snap.val() || "offline";
        setUserStatuses(prev => ({ ...prev, [memberId]: status }));
      });
      unsubscribers.push(unsubscribe);
    });

    return () => unsubscribers.forEach(fn => fn());
  }, [isGroup, groupMembers]);

  // Fetch current user profile
  useEffect(() => {
    const userRef = doc(db, "users", currentUserId);
    const unsubscribe = onSnapshot(userRef, docSnap => {
      if (docSnap.exists()) setCurrentUserProfile(docSnap.data() as UserProfile);
    });
    return () => unsubscribe();
  }, [currentUserId]);

  // Fetch group member profiles
  useEffect(() => {
    if (!isGroup || !groupMembers.length) return;

    const fetchProfiles = async () => {
      const profiles: UserProfile[] = [];
      for (const memberId of groupMembers) {
        const docSnap = await getDoc(doc(db, "users", memberId));
        if (docSnap.exists()) profiles.push({ id: memberId, ...(docSnap.data() as UserProfile) });
      }
      setGroupMemberProfiles(profiles);
    };
    fetchProfiles();
  }, [isGroup, groupMembers]);

  // Listen to messages
  useEffect(() => {
    const messagesRef = isGroup
      ? collection(db, "groupChats", chatWithUserId, "messages")
      : collection(db, "chats", currentUserId, chatWithUserId);

    const q = query(messagesRef, orderBy("timestamp"));

    const unsubscribe = onSnapshot(q, async snapshot => {
      // const msgs: Message[] = await Promise.all(snapshot.docs.map(async docSnap => {
      //   const data = docSnap.data() as Omit<Message, "id">;
      //   const messageId = docSnap.id;

      //   const threadRef = isGroup
      //     ? collection(db, "groupChats", chatWithUserId, "messages", messageId, "threads")
      //     : collection(db, "chats", currentUserId, chatWithUserId, messageId, "threads");

      //   const threadSnapshot = await getDocs(threadRef);

      //   // Real-time listener for threads (optional: can be added for each message if performance allows)
      //   onSnapshot(threadRef, threadSnap => {
      //     const count = threadSnap.size;
      //     setMessages(prev =>
      //       prev.map(m => m.id === messageId ? { ...m, threadCount: count } : m)
      //     );
      //   });

      //   return { id: messageId, ...data, threadCount: threadSnapshot.size };
      // }));
      const msgs: Message[] = [];

      const threadUnsubscribers: (() => void)[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Omit<Message, "id">;
        const messageId = docSnap.id;

        const threadRef = isGroup
          ? collection(db, "groupChats", chatWithUserId, "messages", messageId, "threads")
          : collection(db, "chats", currentUserId, chatWithUserId, messageId, "threads");

        const threadSnapshot = await getDocs(threadRef);
        let threadCount = threadSnapshot.size;

        // Real-time thread count listener
        const threadUnsub = onSnapshot(threadRef, threadSnap => {
          const count = threadSnap.size;
          setMessages(prev =>
            prev.map(m => m.id === messageId ? { ...m, threadCount: count } : m)
          );
        });
        threadUnsubscribers.push(threadUnsub);

        msgs.push({ id: messageId, ...data, threadCount });
      }
      setMessages(msgs);

      // Mark read
      let newUnreadCount = 0;
      const batch: Promise<any>[] = [];
      msgs.forEach(msg => {
        if (!msg.readBy?.[currentUserId] && msg.senderId !== currentUserId) newUnreadCount += 1;

        if (!msg.readBy?.[currentUserId]) {
          const msgRef = isGroup
            ? doc(db, "groupChats", chatWithUserId, "messages", msg.id)
            : doc(db, "chats", currentUserId, chatWithUserId, msg.id);
          batch.push(setDoc(msgRef, { readBy: { ...(msg.readBy || {}), [currentUserId]: true } }, { merge: true }));
        }
      });
      setUnreadCount(newUnreadCount);
      if (batch.length > 0) await Promise.all(batch);
        return () => {
        // Clean up thread listeners to prevent memory leaks
        threadUnsubscribers.forEach(fn => fn());
      };
    });

    return () => unsubscribe();
  }, [chatWithUserId, currentUserId, isGroup]);

  useEffect(scrollToBottom, [messages]);

  const sendMessage = async (text?: string, imageUrl?: string) => {
    if (!text?.trim() && !imageUrl) return;

    const senderSnap = await getDoc(doc(db, "users", currentUserId));
    const senderData = senderSnap.data();
    const senderName = senderData?.username || "Unknown";
    const senderAvatar = senderData?.avatar || `https://avatars.dicebear.com/api/identicon/${currentUserId}.svg`;

    const messageRef = isGroup
      ? doc(collection(db, "groupChats", chatWithUserId, "messages"))
      : doc(collection(db, "chats", currentUserId, chatWithUserId));

    const messageData: Message = {
      id: messageRef.id,
      text: text || "",
      senderId: currentUserId,
      senderName,
      senderAvatar,
      timestamp: serverTimestamp(),
      imageUrl: imageUrl ?? null,
      reactions: {},
      to: chatWithUserId,
      readBy: { [currentUserId]: true },
    };

    try {
      if (isGroup) await setDoc(messageRef, messageData);
      else await Promise.all([
        setDoc(messageRef, messageData),
        setDoc(doc(db, "chats", chatWithUserId, currentUserId, messageRef.id), messageData),
      ]);
      setMessage("");
    } catch (err) {
      console.error("Error sending message:", err);
    }
  };

  const toggleReaction = async (msg: Message, emoji: string) => {
    const messageRef = isGroup
      ? doc(db, "groupChats", chatWithUserId, "messages", msg.id)
      : doc(db, "chats", currentUserId, chatWithUserId, msg.id);

    const updatedReactions = { ...(msg.reactions || {}) };
    if (updatedReactions[currentUserId] === emoji) delete updatedReactions[currentUserId];
    else updatedReactions[currentUserId] = emoji;

    // Optimistically update UI
    setMessages(prev =>
      prev.map(m => m.id === msg.id ? { ...m, reactions: updatedReactions } : m)
    );

    try {
      await setDoc(messageRef, { reactions: updatedReactions }, { merge: true });
      //setSelectedMessageId(null);
    } catch (err) {
      console.error("Failed to update reactions:", err);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    const file = e.target.files[0];
    const fileRef = storageRef(storage, `chatImages/${currentUserId}-${Date.now()}-${file.name}`);
    setUploading(true);

    try {
      await uploadBytes(fileRef, file);
      const url = await getDownloadURL(fileRef);
      await sendMessage("", url);
    } catch (err) {
      console.error(err);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  if (!profile || !currentUserProfile) return null;

  return (
    <div ref={chatBoxRef} className="flex flex-col h-full max-h-screen bg-white dark:bg-gray-800 shadow-md rounded-md border border-gray-200 dark:border-gray-700 relative">
      {/* Header */}
      <div className="flex items-center p-4 border-b border-gray-200 dark:border-gray-700 justify-between">
        <div className="flex items-center">
          <img src={profile.avatar || "/default-avatar.png"} alt={profile.username} className="w-10 h-10 rounded-full mr-3" />
          <div>
            <div className="font-bold text-gray-900 dark:text-gray-100">{profile.username}</div>
            {!isGroup && (
              <div className={`text-sm ${
                profile.onlineStatus === "online" ? "text-green-500" :
                profile.onlineStatus === "onBreak" ? "text-yellow-400" :
                "text-gray-500"
              }`}>
                {profile.onlineStatus === "online" ? "Online" :
                 profile.onlineStatus === "onBreak" ? "On Break" :
                 "Offline"}
              </div>
            )}
            {isGroup && (
              <div className="flex dark:border-gray-700">
                <div className="flex items-center space-x-2">
                  <div
                    className="text-sm text-gray-500 dark:text-gray-400 cursor-pointer relative"
                    onClick={() => setShowMembers(prev => !prev)}
                  >
                    {groupMemberProfiles.length} members
                    {unreadCount > 0 && (
                      <span className="absolute -top-2 -right-4 bg-red-500 text-white text-xs font-bold rounded-full px-2">
                        {unreadCount}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex -space-x-2">
                  {groupMemberProfiles.map((member) => {
                    const status = userStatuses[member.id!] || "offline";
                    return (
                      <img
                        key={member.id}
                        src={member.avatar || `https://avatars.dicebear.com/api/identicon/${member.id}.svg`}
                        alt={member.username}
                        className={`w-6 h-6 rounded-full border-2 border-white ${
                          status === "online" ? "ring-2 ring-green-500" :
                          status === "onBreak" ? "ring-2 ring-yellow-400" :
                          "ring-2 ring-gray-400"
                        }`}
                        title={status.charAt(0).toUpperCase() + status.slice(1)}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Members List */}
      {showMembers && (
        <div
          ref={memberListRef}
          className="absolute top-16 left-4 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md shadow-lg p-4 w-64 z-50"
        >
          <h3 className="font-semibold mb-2 text-gray-800 dark:text-gray-100">Group Members</h3>
          <ul className="space-y-2 max-h-64 overflow-y-auto">
            {groupMemberProfiles.map((member) => {
              const status = userStatuses[member.id!] || "offline";
              const statusColor =
                status === "online" ? "text-green-500" :
                status === "onBreak" ? "text-yellow-400" :
                "text-gray-500";

              const statusText =
                status === "online" ? "Online" :
                status === "onBreak" ? "On Break" :
                "Offline";
              return (
                <li key={member.id} className="flex items-center space-x-2">
                  <img
                    src={member.avatar || `https://avatars.dicebear.com/api/identicon/${member.id}.svg`}
                    alt={member.username}
                    className="w-6 h-6 rounded-full"
                  />
                  <div className="flex-1">
                    <div className="text-sm font-medium text-gray-900 dark:text-gray-100">{member.username}</div>
                    <div className={`text-xs ${statusColor}`}>{statusText}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map(msg => {
          const isSender = msg.senderId === currentUserId;

          return (
            <div key={msg.id}
            ref={el => { messageRefs.current[msg.id] = el }} 
            className={`flex ${isSender ? "justify-end" : "justify-start"} items-end`}>
              <div className="flex flex-col max-w-xs relative">
                {/* Message bubble */}
                <div
                  className={`px-4 py-2 rounded-lg break-words cursor-pointer ${isSender ? "bg-blue-500 text-white" : "bg-gray-200 dark:bg-gray-700 text-gray-900 dark:text-gray-100"}`}
                  onMouseEnter={() => {
                    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
                    setHoveredMessageId(msg.id);
                  }}
                  onMouseLeave={() => {
                    hoverTimeoutRef.current = setTimeout(() => {
                      setHoveredMessageId(null);
                    }, 300); // 300ms delay before closing
                  }}
                  onClick={() => setModalMessage(msg)}
                >
                  {msg.text}
                </div>

                {/* Reaction popup (only on hover & not when thread open) */}
                {hoveredMessageId === msg.id && selectedMessageId !== msg.id && (
                  <div
                    ref={popupRef}
                    onMouseEnter={() => {
                      if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
                      setHoveredMessageId(msg.id);
                    }}
                    onMouseLeave={() => {
                      hoverTimeoutRef.current = setTimeout(() => {
                        setHoveredMessageId(null);
                      }, 300);
                    }}
                    className={`absolute ${isSender ? "right-0" : "left-0"} flex bg-white shadow-lg rounded-full p-1 z-50 -top-10`}
                  >
                    {emojiReactions.map((emoji) => (
                      <button
                        key={emoji}
                        className="text-lg px-1 hover:scale-125 transition-transform"
                        onClick={() => toggleReaction(msg, emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                    <button
                      className="text-xs ml-2 text-blue-500 hover:underline"
                      onClick={() => setSelectedMessageId(msg.id)}
                    >
                      Reply
                    </button>
                  </div>
                )}

                {/* Reply count button */}
                {(msg.threadCount ?? 0) > 0 && (
                  <button
                    className="text-blue-500 text-xs mt-1 hover:underline"
                    onClick={() => setSelectedMessageId(msg.id)}
                  >
                    {msg.threadCount} {msg.threadCount! > 1 ? "Replies" : "Reply"}
                  </button>
                )}

                {/* Reactions */}
                {msg.reactions && Object.keys(msg.reactions).length > 0 && (
                  <div className="flex space-x-1 mt-1">
                    {Object.entries(msg.reactions).map(([userId, emoji]) => (
                      <span key={userId} className="text-sm px-1 py-0.5 bg-gray-200 dark:bg-gray-700 rounded-full">
                        {emoji}
                      </span>
                    ))}
                  </div>
                )}


                {/* Show thread only if this message is selected */}
                {selectedMessageId === msg.id && (
                  <ThreadChatBox
                    parentMessage={msg}
                    currentUserId={currentUserId}
                    chatWithUserId={chatWithUserId}
                    isGroup={isGroup}
                    onClose={() => setSelectedMessageId(null)}
                    onThreadSent={() => {
                      // Increment reply count in real-time for the parent message
                      setMessages(prev =>
                        prev.map(m => m.id === msg.id ? { ...m, threadCount: (m.threadCount ?? 0) + 1 } : m)
                      );
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="relative w-full">
        <div className="relative w-full flex items-center border-t border-gray-200 dark:border-gray-700 p-3">
          <input
            type="text"
            placeholder="Type a message..."
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={e => e.key === "Enter" && sendMessage(message)}
            className="flex-1 border border-gray-300 dark:border-gray-600 rounded-lg p-2 mr-2 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white"
          />
          <button type="button" ref={emojiButtonRef} onClick={() => setShowEmojiPicker(prev => !prev)} className="mr-2 text-xl">😀</button>
          {showEmojiPicker && (
            <div ref={emojiPickerRef} className="absolute bottom-12 left-0 z-50 shadow-lg" style={{ minWidth: "280px" }}>
              <EmojiPicker onEmojiClick={handleEmojiClick} />
            </div>
          )}
          <label className="bg-gray-300 dark:bg-gray-600 hover:bg-gray-400 px-3 py-2 rounded cursor-pointer text-sm">
            {uploading ? "Uploading..." : "📷"}
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>
          <button onClick={() => sendMessage(message)} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg">
            Send
          </button>
        </div>
      </div>
    </div>
  );
};

export default ChatBox;
