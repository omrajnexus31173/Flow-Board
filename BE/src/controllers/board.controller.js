const store = require('../db/store');

async function createBoard(req, res) {
    try {
        const { name, description } = req.body;
        const { orgId } = req.params;
        if (!store.isUuid(orgId)) return res.status(404).json({ message: 'Organisation not found' });
        const cleanName = typeof name === 'string' ? name.trim() : '';
        const cleanDescription = typeof description === 'string' ? description.trim() : '';
        if (!cleanName || cleanName.length > 120) return res.status(400).json({ message: 'Board name is required (120 characters max)' });
        if (cleanDescription.length > 1000) return res.status(400).json({ message: 'Description must be 1000 characters or fewer' });

        const membership = await store.findMembership(orgId, req.user.id);
        if (!membership) {
            return res.status(403).json({ message: 'user is not a member of this organisation' });
        }

        const board = await store.createBoard({
            name: cleanName,
            description: cleanDescription,
            orgId,
            createdBy: req.user.id
        });

        res.status(201).json({ message: 'board created successfully', board });
    } catch (error) {
        console.error('Error creating board:', error.message);
        res.status(500).json({ message: 'error creating board' });
    }
}

async function listBoards(req, res) {
    try {
        const { orgId } = req.params;
        if (!store.isUuid(orgId)) return res.status(404).json({ message: 'Organisation not found' });

        const membership = await store.findMembership(orgId, req.user.id);
        if (!membership) {
            return res.status(403).json({ message: 'not a member of this organisation' });
        }

        const boards = await store.listBoardsByOrg(orgId);

        res.status(200).json({ boards, message: 'boards fetched successfully' });
    } catch (error) {
        console.error('Error listing boards:', error.message);
        res.status(500).json({ message: 'error fetching boards' });
    }
}

async function deleteBoard(req, res) {
    try {
        const { boardId } = req.params;
        if (!store.isUuid(boardId)) return res.status(404).json({ message: 'Board not found' });

        const board = await store.findBoardById(boardId);
        if (!board) {
            return res.status(404).json({ message: 'board not found' });
        }

        const membership = await store.findMembership(board.orgId, req.user.id);
        if (!membership || membership.role !== 'admin') {
            return res.status(403).json({ message: 'admin access is required to delete boards' });
        }

        // Cards on the board are removed by the FK cascade.
        const deleted = await store.deleteBoard(boardId);
        if (!deleted) {
            return res.status(500).json({ message: 'error in deleting board, try again later' });
        }

        res.status(200).json({ message: 'board deleted successfully' });
    } catch (error) {
        console.error('Error deleting board:', error.message);
        res.status(500).json({ message: 'error deleting board' });
    }
}

module.exports = { createBoard, listBoards, deleteBoard };
