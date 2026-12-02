// In-memory database adapter with identical interface to createNeonDatabase
// Used for automated unit/integration tests and offline local Node dev fallback.

export function createMemoryDatabase() {
  const users = [];
  const items = [];
  const likes = [];
  const comments = [];

  const nowIso = () => new Date().toISOString();

  function sanitizeUser(u) {
    if (!u) return null;
    const { password_hash: _pw, ...rest } = u;
    return { ...rest };
  }

  function enrichItem(item, viewerId = null) {
    const author = users.find((u) => u.id === item.created_by);
    const itemLikes = likes.filter((l) => l.item_id === item.id);
    const itemComments = comments.filter((c) => c.item_id === item.id);
    return {
      ...item,
      author_username: author?.username || 'unknown',
      author_display_name: author?.display_name || 'Unknown',
      author_avatar_key: author?.avatar_key || null,
      likes_count: itemLikes.length,
      comments_count: itemComments.length,
      liked_by_me: viewerId ? itemLikes.some((l) => l.user_id === viewerId) : false
    };
  }

  return {
    kind: 'memory',

    async findUserById(id) {
      return sanitizeUser(users.find((u) => u.id === id) || null);
    },

    async findUserWithPasswordByIdentifier(identifier) {
      const norm = identifier.trim().toLowerCase();
      const found = users.find(
        (u) => u.email.toLowerCase() === norm || u.username.toLowerCase() === norm
      );
      return found ? { ...found } : null;
    },

    async createUser({ username, email, passwordHash, displayName, role = 'user' }) {
      const uname = username.toLowerCase();
      const mail = email.toLowerCase();
      if (users.some((u) => u.username === uname || u.email === mail)) {
        const err = new Error('Username or email already exists');
        err.code = '23505';
        throw err;
      }
      const user = {
        id: crypto.randomUUID(),
        username: uname,
        email: mail,
        password_hash: passwordHash,
        display_name: displayName,
        bio: '',
        avatar_key: null,
        role,
        created_at: nowIso(),
        updated_at: nowIso()
      };
      users.push(user);
      return sanitizeUser(user);
    },

    async updateUserProfile(id, { displayName, bio, avatarKey }) {
      const user = users.find((u) => u.id === id);
      if (!user) return null;
      if (displayName !== undefined && displayName !== null) user.display_name = displayName;
      if (bio !== undefined && bio !== null) user.bio = bio;
      if (avatarKey !== undefined) user.avatar_key = avatarKey;
      user.updated_at = nowIso();
      return sanitizeUser(user);
    },

    async updateUserRole(id, role) {
      const user = users.find((u) => u.id === id);
      if (!user) return null;
      user.role = role;
      user.updated_at = nowIso();
      return sanitizeUser(user);
    },

    async listUsers() {
      return [...users]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((u) => ({
          ...sanitizeUser(u),
          items_count: items.filter((i) => i.created_by === u.id).length,
          likes_count: likes.filter((l) => l.user_id === u.id).length,
          comments_count: comments.filter((c) => c.user_id === u.id).length
        }));
    },

    async getPublicProfile(username, viewerId = null) {
      const user = users.find((u) => u.username.toLowerCase() === username.toLowerCase());
      if (!user) return null;
      const userLikes = likes
        .filter((l) => l.user_id === user.id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 24)
        .map((l) => items.find((i) => i.id === l.item_id))
        .filter(Boolean)
        .map((i) => enrichItem(i, viewerId));

      const recentComments = comments
        .filter((c) => c.user_id === user.id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 20)
        .map((c) => {
          const item = items.find((i) => i.id === c.item_id);
          return {
            id: c.id,
            body: c.body,
            created_at: c.created_at,
            item_id: c.item_id,
            item_title: item?.title || 'Deleted',
            item_type: item?.type || 'image'
          };
        });

      const { email: _e, ...publicUser } = sanitizeUser(user);
      return { user: publicUser, likedItems: userLikes, recentComments };
    },

    async listItems({ type = 'all', category = '', search = '', viewerId = null, limit = 60, offset = 0 }) {
      const q = (search || '').trim().toLowerCase();
      const cat = (category || '').trim().toLowerCase();
      const filtered = items.filter((i) => {
        if (type && type !== 'all' && i.type !== type) return false;
        if (cat && cat !== 'all' && i.category.toLowerCase() !== cat) return false;
        if (q) {
          const hay = `${i.title} ${i.description} ${i.artist_or_author} ${i.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return filtered
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(offset, offset + limit)
        .map((i) => enrichItem(i, viewerId));
    },

    async getItemById(id, viewerId = null) {
      const item = items.find((i) => i.id === id);
      return item ? enrichItem(item, viewerId) : null;
    },

    async createItem({
      type,
      title,
      description = '',
      category = 'Umum',
      tags = [],
      fileKey,
      fileName,
      mimeType,
      fileSize = 0,
      coverKey = null,
      artistOrAuthor = '',
      durationSeconds = 0,
      pageCount = 0,
      metadata = {},
      createdBy
    }) {
      const item = {
        id: crypto.randomUUID(),
        type,
        title,
        description,
        category,
        tags,
        file_key: fileKey,
        file_name: fileName,
        mime_type: mimeType,
        file_size: fileSize,
        cover_key: coverKey,
        artist_or_author: artistOrAuthor,
        duration_seconds: durationSeconds,
        page_count: pageCount,
        metadata,
        created_by: createdBy,
        created_at: nowIso(),
        updated_at: nowIso()
      };
      items.push(item);
      return { ...item };
    },

    async updateItem(id, updates) {
      const item = items.find((i) => i.id === id);
      if (!item) return null;
      if (updates.title !== undefined && updates.title !== null) item.title = updates.title;
      if (updates.description !== undefined && updates.description !== null) item.description = updates.description;
      if (updates.category !== undefined && updates.category !== null) item.category = updates.category;
      if (updates.tags !== undefined) item.tags = updates.tags;
      if (updates.artistOrAuthor !== undefined && updates.artistOrAuthor !== null) item.artist_or_author = updates.artistOrAuthor;
      if (updates.durationSeconds !== undefined && updates.durationSeconds !== null) item.duration_seconds = updates.durationSeconds;
      if (updates.pageCount !== undefined && updates.pageCount !== null) item.page_count = updates.pageCount;
      if (updates.coverKey !== undefined) item.cover_key = updates.coverKey;
      if (updates.fileKey !== undefined && updates.fileKey !== null) item.file_key = updates.fileKey;
      if (updates.fileName !== undefined && updates.fileName !== null) item.file_name = updates.fileName;
      if (updates.mimeType !== undefined && updates.mimeType !== null) item.mime_type = updates.mimeType;
      if (updates.fileSize !== undefined && updates.fileSize !== null) item.file_size = updates.fileSize;
      item.updated_at = nowIso();
      return { ...item };
    },

    async deleteItem(id) {
      const idx = items.findIndex((i) => i.id === id);
      if (idx === -1) return null;
      const [removed] = items.splice(idx, 1);
      for (let i = likes.length - 1; i >= 0; i--) {
        if (likes[i].item_id === id) likes.splice(i, 1);
      }
      for (let i = comments.length - 1; i >= 0; i--) {
        if (comments[i].item_id === id) comments.splice(i, 1);
      }
      return { id: removed.id, file_key: removed.file_key, cover_key: removed.cover_key };
    },

    async toggleLike(userId, itemId) {
      const idx = likes.findIndex((l) => l.user_id === userId && l.item_id === itemId);
      let liked;
      if (idx !== -1) {
        likes.splice(idx, 1);
        liked = false;
      } else {
        likes.push({ id: crypto.randomUUID(), user_id: userId, item_id: itemId, created_at: nowIso() });
        liked = true;
      }
      return {
        liked,
        likes_count: likes.filter((l) => l.item_id === itemId).length
      };
    },

    async listComments(itemId) {
      return comments
        .filter((c) => c.item_id === itemId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((c) => {
          const u = users.find((usr) => usr.id === c.user_id);
          return {
            ...c,
            username: u?.username || 'unknown',
            display_name: u?.display_name || 'Unknown',
            avatar_key: u?.avatar_key || null,
            role: u?.role || 'user'
          };
        });
    },

    async createComment(userId, itemId, body) {
      const comment = {
        id: crypto.randomUUID(),
        user_id: userId,
        item_id: itemId,
        body,
        created_at: nowIso(),
        updated_at: nowIso()
      };
      comments.push(comment);
      const u = users.find((usr) => usr.id === userId);
      return {
        ...comment,
        username: u?.username || 'unknown',
        display_name: u?.display_name || 'Unknown',
        avatar_key: u?.avatar_key || null,
        role: u?.role || 'user'
      };
    },

    async findCommentById(commentId) {
      return comments.find((c) => c.id === commentId) || null;
    },

    async deleteComment(commentId) {
      const idx = comments.findIndex((c) => c.id === commentId);
      if (idx === -1) return null;
      const [removed] = comments.splice(idx, 1);
      return { id: removed.id };
    },

    async getStats() {
      return {
        total_users: users.length,
        total_items: items.length,
        total_images: items.filter((i) => i.type === 'image').length,
        total_soundtracks: items.filter((i) => i.type === 'soundtrack').length,
        total_pdfs: items.filter((i) => i.type === 'pdf').length,
        total_likes: likes.length,
        total_comments: comments.length
      };
    }
  };
}
