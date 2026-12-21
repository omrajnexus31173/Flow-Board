const store = require('../db/store');
const allowedStatuses = new Set(['up_next', 'in_progress', 'done']);

async function createCard(req, res) {
    try {
        const { title, description } = req.body;
        const { boardId } = req.params;
        const cleanTitle = typeof title === 'string' ? title.trim() : '';
        const cleanDescription = typeof description === 'string' ? description.trim() : '';
        if (!cleanTitle || cleanTitle.length > 180) return res.status(400).json({ message: 'Card title is required (180 characters max)' });
        if (cleanDescription.length > 2000) return res.status(400).json({ message: 'Description must be 2000 characters or fewer' });
        if (!store.isUuid(boardId)) return res.status(404).json({ message: 'Board not found' });

        const board = await store.findBoardById(boardId);
        if (!board) {
            return res.status(404).json({ message: 'board not found' });
        }

        const membership = await store.findMembership(board.orgId, req.user.id);
        if (!membership) {
            return res.status(403).json({ message: 'not a member of this organisation' });
        }

        const card = await store.createCard({
            title: cleanTitle,
            description: cleanDescription,
            boardId,
            createdBy: req.user.id
        });

        res.status(201).json({ message: 'card created successfully', card });
    } catch (error) {
        console.error('Error creating card:', error.message);
        res.status(500).json({ message: 'error creating card' });
    }
}

async function getCards(req, res) {
    try {
        const { boardId } = req.params;
        if (!store.isUuid(boardId)) return res.status(404).json({ message: 'Board not found' });

        const board = await store.findBoardById(boardId);
        if (!board) {
            return res.status(404).json({ message: 'board not found' });
        }

        const membership = await store.findMembership(board.orgId, req.user.id);
        if (!membership) {
            return res.status(403).json({ message: 'not a member of this organisation' });
        }

        const cards = await store.listCardsByBoard(boardId);
        res.status(200).json({ cards, message: 'cards fetched successfully' });
    } catch (error) {
        console.error('Error fetching cards:', error.message);
        res.status(500).json({ message: 'error fetching cards' });
    }
}

async function updateCardStatus(req, res) {
    try {
        const { cardId } = req.params;
        const { status } = req.body;
        if (!allowedStatuses.has(status)) return res.status(400).json({ message: 'A valid card status is required' });
        if (!store.isUuid(cardId)) return res.status(404).json({ message: 'Card not found' });

        const card = await store.findCardById(cardId);
        if (!card) {
            return res.status(404).json({ message: 'Card not found' });
        }
        const board = await store.findBoardById(card.boardId);
        if (!board) return res.status(404).json({ message: 'Board not found' });
        const membership = await store.findMembership(board.orgId, req.user.id);
        if (!membership) return res.status(403).json({ message: 'You are not a member of this organisation' });

        const savedCard = await store.updateCardStatus(cardId, status);
        if (!savedCard) {
            return res.status(500).json({ message: 'error in saving card, try again' });
        }

        res.status(200).json({ message: 'status updated successfully', card: savedCard });
    } catch (error) {
        console.error('Error updating card:', error.message);
        res.status(500).json({ message: 'error updating card' });
    }
}

async function deleteCard(req, res) {
    try {
        const { cardId } = req.params;
        if (!store.isUuid(cardId)) return res.status(404).json({ message: 'Card not found' });

        const card = await store.findCardById(cardId);
        if (!card) {
            return res.status(404).json({ message: 'Card not found' });
        }

        const board = await store.findBoardById(card.boardId);
        if (!board) return res.status(404).json({ message: 'Board not found' });
        const membership = await store.findMembership(board.orgId, req.user.id);

        if (!membership || membership.role !== 'admin') {
            return res.status(403).json({ message: 'admin access required to delete cards' });
        }

        await store.deleteCard(cardId);
        res.status(200).json({ message: 'card deleted successfully' });
    } catch (error) {
        console.error('Error deleting card:', error.message);
        res.status(500).json({ message: 'error deleting card' });
    }
}

module.exports = { createCard, getCards, updateCardStatus, deleteCard };
