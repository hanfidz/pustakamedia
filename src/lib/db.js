import { neon } from '@neondatabase/serverless';

export function createNeonDatabase(databaseUrl) {
  const sql = neon(databaseUrl);

  return {
    kind: 'neon',

    async findUserById(id) {
      const rows = await sql`
        SELECT id, username, email, display_name, bio, avatar_key, role, created_at, updated_at
        FROM users
        WHERE id = ${id}::uuid
        LIMIT 1
      `;
      return rows[0] || null;
    },

    async findUserWithPasswordByIdentifier(identifier) {
      const normalized = identifier.trim().toLowerCase();
      const rows = await sql`
        SELECT id, username, email, password_hash, display_name, bio, avatar_key, role, created_at, updated_at
        FROM users
        WHERE LOWER(email) = ${normalized} OR LOWER(username) = ${normalized}
        LIMIT 1
      `;
      return rows[0] || null;
    },

    async createUser({ username, email, passwordHash, displayName, role = 'user' }) {
      const rows = await sql`
        INSERT INTO users (username, email, password_hash, display_name, role)
        VALUES (${username.toLowerCase()}, ${email.toLowerCase()}, ${passwordHash}, ${displayName}, ${role})
        RETURNING id, username, email, display_name, bio, avatar_key, role, created_at, updated_at
      `;
      return rows[0];
    },

    async updateUserProfile(id, { displayName, bio, avatarKey }) {
      const rows = await sql`
        UPDATE users
        SET
          display_name = COALESCE(${displayName ?? null}, display_name),
          bio = COALESCE(${bio ?? null}, bio),
          avatar_key = CASE WHEN ${avatarKey !== undefined} THEN ${avatarKey ?? null} ELSE avatar_key END,
          updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING id, username, email, display_name, bio, avatar_key, role, created_at, updated_at
      `;
      return rows[0] || null;
    },

    async updateUserRole(id, role) {
      const rows = await sql`
        UPDATE users
        SET role = ${role}, updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING id, username, email, display_name, bio, avatar_key, role, created_at, updated_at
      `;
      return rows[0] || null;
    },

    async listUsers() {
      return await sql`
        SELECT
          u.id, u.username, u.email, u.display_name, u.bio, u.avatar_key, u.role, u.created_at,
          (SELECT COUNT(*)::int FROM items i WHERE i.created_by = u.id) AS items_count,
          (SELECT COUNT(*)::int FROM likes l WHERE l.user_id = u.id) AS likes_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.user_id = u.id) AS comments_count
        FROM users u
        ORDER BY u.created_at DESC
      `;
    },

    async getPublicProfile(username, viewerId = null) {
      const rows = await sql`
        SELECT id, username, display_name, bio, avatar_key, role, created_at
        FROM users
        WHERE LOWER(username) = ${username.toLowerCase()}
        LIMIT 1
      `;
      const user = rows[0];
      if (!user) return null;

      const likedItems = await sql`
        SELECT
          i.*,
          u.username AS author_username,
          u.display_name AS author_display_name,
          u.avatar_key AS author_avatar_key,
          (SELECT COUNT(*)::int FROM likes l2 WHERE l2.item_id = i.id) AS likes_count,
          (SELECT COUNT(*)::int FROM comments c2 WHERE c2.item_id = i.id) AS comments_count,
          CASE WHEN ${viewerId}::uuid IS NOT NULL THEN EXISTS(
            SELECT 1 FROM likes l3 WHERE l3.item_id = i.id AND l3.user_id = ${viewerId}::uuid
          ) ELSE false END AS liked_by_me
        FROM likes l
        JOIN items i ON i.id = l.item_id
        JOIN users u ON u.id = i.created_by
        WHERE l.user_id = ${user.id}::uuid
        ORDER BY l.created_at DESC
        LIMIT 24
      `;

      const recentComments = await sql`
        SELECT
          c.id, c.body, c.created_at, c.item_id,
          i.title AS item_title, i.type AS item_type
        FROM comments c
        JOIN items i ON i.id = c.item_id
        WHERE c.user_id = ${user.id}::uuid
        ORDER BY c.created_at DESC
        LIMIT 20
      `;

      return { user, likedItems, recentComments };
    },

    async listItems({ type = 'all', category = '', search = '', viewerId = null, limit = 60, offset = 0 }) {
      const typeFilter = type && type !== 'all' ? type : null;
      const catFilter = category && category !== 'all' ? category.trim() : null;
      const searchPattern = search && search.trim() ? `%${search.trim().toLowerCase()}%` : null;

      return await sql`
        SELECT
          i.*,
          u.username AS author_username,
          u.display_name AS author_display_name,
          u.avatar_key AS author_avatar_key,
          (SELECT COUNT(*)::int FROM likes l WHERE l.item_id = i.id) AS likes_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.item_id = i.id) AS comments_count,
          CASE WHEN ${viewerId}::uuid IS NOT NULL THEN EXISTS(
            SELECT 1 FROM likes l2 WHERE l2.item_id = i.id AND l2.user_id = ${viewerId}::uuid
          ) ELSE false END AS liked_by_me
        FROM items i
        JOIN users u ON u.id = i.created_by
        WHERE (${typeFilter}::text IS NULL OR i.type = ${typeFilter})
          AND (${catFilter}::text IS NULL OR LOWER(i.category) = LOWER(${catFilter}))
          AND (
            ${searchPattern}::text IS NULL
            OR LOWER(i.title) LIKE ${searchPattern}
            OR LOWER(i.description) LIKE ${searchPattern}
            OR LOWER(i.artist_or_author) LIKE ${searchPattern}
            OR LOWER(i.category) LIKE ${searchPattern}
          )
        ORDER BY i.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    },

    async getItemById(id, viewerId = null) {
      const rows = await sql`
        SELECT
          i.*,
          u.username AS author_username,
          u.display_name AS author_display_name,
          u.avatar_key AS author_avatar_key,
          (SELECT COUNT(*)::int FROM likes l WHERE l.item_id = i.id) AS likes_count,
          (SELECT COUNT(*)::int FROM comments c WHERE c.item_id = i.id) AS comments_count,
          CASE WHEN ${viewerId}::uuid IS NOT NULL THEN EXISTS(
            SELECT 1 FROM likes l2 WHERE l2.item_id = i.id AND l2.user_id = ${viewerId}::uuid
          ) ELSE false END AS liked_by_me
        FROM items i
        JOIN users u ON u.id = i.created_by
        WHERE i.id = ${id}::uuid
        LIMIT 1
      `;
      return rows[0] || null;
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
      const rows = await sql`
        INSERT INTO items (
          type, title, description, category, tags,
          file_key, file_name, mime_type, file_size, cover_key,
          artist_or_author, duration_seconds, page_count, metadata, created_by
        )
        VALUES (
          ${type}, ${title}, ${description}, ${category}, ${tags},
          ${fileKey}, ${fileName}, ${mimeType}, ${fileSize}, ${coverKey},
          ${artistOrAuthor}, ${durationSeconds}, ${pageCount}, ${JSON.stringify(metadata)}::jsonb, ${createdBy}::uuid
        )
        RETURNING *
      `;
      return rows[0];
    },

    async updateItem(id, { title, description, category, tags, artistOrAuthor, durationSeconds, pageCount, coverKey, fileKey, fileName, mimeType, fileSize }) {
      const rows = await sql`
        UPDATE items
        SET
          title = COALESCE(${title ?? null}, title),
          description = COALESCE(${description ?? null}, description),
          category = COALESCE(${category ?? null}, category),
          tags = CASE WHEN ${tags !== undefined} THEN ${tags ?? []}::text[] ELSE tags END,
          artist_or_author = COALESCE(${artistOrAuthor ?? null}, artist_or_author),
          duration_seconds = COALESCE(${durationSeconds ?? null}, duration_seconds),
          page_count = COALESCE(${pageCount ?? null}, page_count),
          cover_key = CASE WHEN ${coverKey !== undefined} THEN ${coverKey ?? null} ELSE cover_key END,
          file_key = COALESCE(${fileKey ?? null}, file_key),
          file_name = COALESCE(${fileName ?? null}, file_name),
          mime_type = COALESCE(${mimeType ?? null}, mime_type),
          file_size = COALESCE(${fileSize ?? null}, file_size),
          updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING *
      `;
      return rows[0] || null;
    },

    async deleteItem(id) {
      const rows = await sql`
        DELETE FROM items
        WHERE id = ${id}::uuid
        RETURNING id, file_key, cover_key
      `;
      return rows[0] || null;
    },

    async toggleLike(userId, itemId) {
      const existing = await sql`
        SELECT id FROM likes
        WHERE user_id = ${userId}::uuid AND item_id = ${itemId}::uuid
        LIMIT 1
      `;
      let liked;
      if (existing.length > 0) {
        await sql`
          DELETE FROM likes
          WHERE user_id = ${userId}::uuid AND item_id = ${itemId}::uuid
        `;
        liked = false;
      } else {
        await sql`
          INSERT INTO likes (user_id, item_id)
          VALUES (${userId}::uuid, ${itemId}::uuid)
          ON CONFLICT (user_id, item_id) DO NOTHING
        `;
        liked = true;
      }
      const countRows = await sql`
        SELECT COUNT(*)::int AS count FROM likes WHERE item_id = ${itemId}::uuid
      `;
      return { liked, likes_count: countRows[0]?.count || 0 };
    },

    async listComments(itemId) {
      return await sql`
        SELECT
          c.id, c.item_id, c.user_id, c.body, c.created_at, c.updated_at,
          u.username, u.display_name, u.avatar_key, u.role
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.item_id = ${itemId}::uuid
        ORDER BY c.created_at DESC
      `;
    },

    async createComment(userId, itemId, body) {
      const rows = await sql`
        INSERT INTO comments (user_id, item_id, body)
        VALUES (${userId}::uuid, ${itemId}::uuid, ${body})
        RETURNING id, item_id, user_id, body, created_at, updated_at
      `;
      const comment = rows[0];
      const userRows = await sql`
        SELECT username, display_name, avatar_key, role
        FROM users WHERE id = ${userId}::uuid LIMIT 1
      `;
      return { ...comment, ...userRows[0] };
    },

    async findCommentById(commentId) {
      const rows = await sql`
        SELECT id, item_id, user_id, body, created_at
        FROM comments WHERE id = ${commentId}::uuid LIMIT 1
      `;
      return rows[0] || null;
    },

    async deleteComment(commentId) {
      const rows = await sql`
        DELETE FROM comments WHERE id = ${commentId}::uuid RETURNING id
      `;
      return rows[0] || null;
    },

    async getStats() {
      const rows = await sql`
        SELECT
          (SELECT COUNT(*)::int FROM users) AS total_users,
          (SELECT COUNT(*)::int FROM items) AS total_items,
          (SELECT COUNT(*)::int FROM items WHERE type = 'image') AS total_images,
          (SELECT COUNT(*)::int FROM items WHERE type = 'soundtrack') AS total_soundtracks,
          (SELECT COUNT(*)::int FROM items WHERE type = 'pdf') AS total_pdfs,
          (SELECT COUNT(*)::int FROM likes) AS total_likes,
          (SELECT COUNT(*)::int FROM comments) AS total_comments
      `;
      return rows[0];
    }
  };
}
