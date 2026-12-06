/**
 * Mediterranean Wellness API Client  (2026-12-07a: Liam's greeting (Will 12-07); 2026-12-01a: Dundee's greeting; 2026-11-29: sends from_button when a button sent the message; 2026-11-25: sends localDate with each chat message; 2026-11-13: N16 nutrition per serving parsed from Recipe Info)
 * Connects frontend to n8n Cloud backend
 */

class MediterraneanWellnessClient {
    constructor(baseUrl) {
        this.baseUrl = baseUrl || 'https://n8n-admin.willclower.com/webhook';
        this.userToken = localStorage.getItem('mw_token');
        this.currentAssistant = localStorage.getItem('mw_assistant') || 'nona';
        this.userId = localStorage.getItem('mw_user_id') || this.generateTempUserId();
        this.sessionId = this.generateSessionId();
    }

    generateTempUserId() {
        const tempId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('mw_user_id', tempId);
        return tempId;
    }

    generateSessionId() {
        // Daily session: resets each calendar day so chat memory stays fresh
        const today = new Date().toISOString().split('T')[0]; // "2026-03-05"
        return this.userId + '_' + today;
    }

// opts.auto = true: the page is asking on its own (featured recipe, reopening a recipe), not the member typing.
// Nona then doesn't count it as an intake answer, a memory, or a graded exchange (N8, 2026-10-27).
async sendMessage(message, proactiveLogId = null, signal = null, opts = {}) {
        try {
            const webhookPath = `${this.currentAssistant}_chat`;
            
            const response = await fetch(`${this.baseUrl}/${webhookPath}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chatInput: message,
                    userId: this.userId,
                    sessionId: this.sessionId,
                    userName: 'User',
                    localDate: (() => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); })(),   // 2026-11-25: the member's own day, for Health Hub entries from chat
                    ...(proactiveLogId && { loadProactive: true, proactive_log_id: proactiveLogId }),
                    ...(opts.auto && { auto_request: true }),
                    ...(opts.button && { from_button: true })   // 2026-11-29: a chat or page button sent this (our own text, never a Health Hub report)
                }),
                ...(signal && { signal })
            });
            

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }

            const text = await response.text();
            
            let data;
            try {
                data = JSON.parse(text);
                // Keep the page's "intake done" flag in step with what the guide says (N8; 3b 10-29: the intake is shared, so any guide)
                if (typeof data.intake_completed === 'boolean') {
                    localStorage.setItem('mw_intake_completed', data.intake_completed ? 'true' : 'false');
                }
                const messageText = data.message || data.response || data.text || text;
                
   return {
    success: true,
    ...data,
    message: messageText,
    assistant: this.currentAssistant,
    isRecipe: data.isRecipe !== undefined ? data.isRecipe : this.isRecipeResponse(messageText)
};
            } catch (e) {
                return {
                    success: true,
                    message: text,
                    isRecipe: this.isRecipeResponse(text),
                    assistant: this.currentAssistant
                };
            }

} catch (error) {
            if (error.name === 'AbortError') {
                return { success: false, aborted: true, message: '' };
            }
            console.error('Send message error:', error);
            return {
                success: false,
                error: error.message,
                message: 'I stopped the search for you. But no problem tesoro, can I help you find something else?'
            };
        }
    }

    isRecipeResponse(text) {
 const markers = [
            /#{1,4}\s*(?:What\s+)?You['\u2019]ll\s+Need/i,
            /#{1,4}\s*(?:What\s+)?To\s+Do/i
        ];
        return markers.some(m => m.test(text));
    }

    parseRecipe(text) {
        const recipe = { 
            title: '', 
            summary: '', 
            ingredients: [], 
            instructions: [], 
            notes: '', 
            summary2: '', 
            tags: [],
            recipeInfo: {}
        };
        
        // Title
        const titleMatch = text.match(/^#{1,3}\s+(.+)$/m);
        if (titleMatch) recipe.title = titleMatch[1].trim();
        // N7: a trailing * means "some ingredients may contain an allergen". Keep the title clean (image, save,
        // history and rating all look recipes up by title) and remember the mark for display only.
        if (/\*+$/.test(recipe.title)) {
            recipe.title = recipe.title.replace(/\s*\*+$/, '');
            recipe.mayContain = true;
        }
        
        // Introduction (first paragraph after title, before first ##)
        const summaryMatch = text.match(/^#{1,3}[^\n]+\n+(.+?)(?=\n##)/ms);
        if (summaryMatch) recipe.summary = summaryMatch[1].trim();
        
        // Ingredients
const ingredientsSection = text.match(/#{1,4}\s*(?:What\s+)?You['\u2019]ll\s+Need:?\s*\n+([\s\S]+?)(?=\n#{1,4}\s*(?:What\s+)?To\s+Do)/i);
        if (ingredientsSection) {
recipe.ingredients = ingredientsSection[1].split('\n')
                .map(line => line.trim())
                .filter(line => line.startsWith('-') || line.startsWith('#') || (/^[A-Za-z]/.test(line) && line.endsWith(':')))
 .map(line => {
                    const stripped = line.replace(/^[-*]\s*/, '').replace(/^#{1,4}\s*/, '').trim();
                    const isSubHeading = /^[A-Za-z][^\n]*:$/.test(stripped);
                    if (isSubHeading) {
                        return '**' + stripped.replace(/:$/, '').trim() + '**';
                    }
                    return stripped;
                });
        }
        
// Instructions - collect numbered steps with their sub-content
const instructionsSection = text.match(/#{1,4}\s*(?:What\s+)?To\s+Do:?\s*\n+([\s\S]+?)(?=\n#{1,4}\s*(?:Play\s+With\s+Your\s+Food|Summary|Recipe\s+Info))/i);
        if (instructionsSection) {
            const lines = instructionsSection[1].split('\n');
            const steps = [];
            let currentStep = '';
            
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line) continue;
                
                if (/^\d+\./.test(line)) {
                    if (currentStep) steps.push(currentStep.replace(/\*\*/g, '').trim());
                    currentStep = line.replace(/^\d+\.\s*/, '');
                } else if (currentStep && (line.startsWith('-') || line.length > 0)) {
                    const cleanLine = line.replace(/^-\s*/, '').replace(/\*\*/g, '');
                    currentStep += ' ' + cleanLine;
                }
            }
            if (currentStep) steps.push(currentStep.replace(/\*\*/g, '').trim());
            
            recipe.instructions = steps;
        }
        
        // Play With Your Food
const notesSection = text.match(/#{1,4}\s*Play\s+With\s+Your\s+Food:?\s*\n+([\s\S]+?)(?=\n#{1,4}\s*(?:Summary|Recipe\s+Info)|$)/i);
        if (notesSection) {
            recipe.notes = notesSection[1].replace(/\*\*/g, '').trim();
        }
        
        // Summary (closing)
const summarySection = text.match(/#{1,4}\s*Summary:?\s*\n+([\s\S]+?)(?=\n#{1,4}|\n\*\*Tags|---)/i);
        if (summarySection) {
            recipe.summary2 = summarySection[1].trim();
        }
        
        // Tags
        const tagsSection = text.match(/\*\*Tags:\*\*\s*\n([\s\S]+?)(?=---|##\s+Recipe Info|$)/);
        if (tagsSection) {
            recipe.tags = tagsSection[1].split('\n')
                .filter(line => line.trim().startsWith('-'))
                .map(line => line.replace(/^-\s*/, '').trim());
        }
        
        // Recipe Info - Parse into structured object
        const recipeInfoSection = text.match(/---\s*\n+##\s+Recipe Info\s*\n+([\s\S]+?)$|##\s+Recipe Info\s*\n+([\s\S]+?)$/);
        if (recipeInfoSection) {
            const infoText = recipeInfoSection[1] || recipeInfoSection[2];
            recipe.recipeInfo = {};
            
            // Extract servings - handle bold formatting
            const servingsMatch = infoText.match(/\*{0,2}Servings:\*{0,2}\s*(\d+)/i);
            if (servingsMatch) recipe.recipeInfo.servings = parseInt(servingsMatch[1]);
            
            // Extract prep time
            const prepMatch = infoText.match(/\*{0,2}Prep Time:\*{0,2}\s*(\d+)/i);
            if (prepMatch) recipe.recipeInfo.prep_time_minutes = parseInt(prepMatch[1]);
            
            // Extract cook time
            const cookMatch = infoText.match(/\*{0,2}Cook Time:\*{0,2}\s*(\d+)/i);
            if (cookMatch) recipe.recipeInfo.cook_time_minutes = parseInt(cookMatch[1]);
            
            // Extract total time
            const totalMatch = infoText.match(/\*{0,2}Total Time:\*{0,2}\s*(\d+)/i);
            if (totalMatch) recipe.recipeInfo.total_time_minutes = parseInt(totalMatch[1]);
            
            // Extract calories
            const caloriesMatch = infoText.match(/\*{0,2}Calories:\*{0,2}\s*(\d+)/i);
            if (caloriesMatch) recipe.recipeInfo.calories_per_serving = parseInt(caloriesMatch[1]);
            
            // N16 (2026-11-13): nutrition per serving, worked out from the ingredients (Nona's Recipe Info lines).
            // Only present when the recipe has computed nutrition; otherwise none is shown.
            const num = re => { const m = infoText.match(re); return m ? parseFloat(m[1]) : null; };
            const nutrition = {
                protein_g: num(/^[-*\s]*Protein:\*{0,2}\s*([\d.]+)/im),
                fat_g:     num(/^[-*\s]*Fat:\*{0,2}\s*([\d.]+)/im),
                sat_fat_g: num(/^[-*\s]*Saturated Fat:\*{0,2}\s*([\d.]+)/im),
                carbs_g:   num(/^[-*\s]*Carbohydrates:\*{0,2}\s*([\d.]+)/im),
                fiber_g:   num(/^[-*\s]*Fiber:\*{0,2}\s*([\d.]+)/im),
                sugars_g:  num(/^[-*\s]*Sugar:\*{0,2}\s*([\d.]+)/im),
                sodium_mg: num(/^[-*\s]*Sodium:\*{0,2}\s*([\d.]+)/im)
            };
            if (Object.values(nutrition).some(v => v !== null)) {
                nutrition.salt_to_taste_note = /Sodium doesn.t include salt added to taste/i.test(infoText);
                recipe.nutrition = nutrition;
            }
            
            // Extract dietary tags
            const dietaryMatch = infoText.match(/\*{0,2}Dietary Tags:\*{0,2}\s*(.+)$/m);
            if (dietaryMatch) {
                recipe.recipeInfo.dietary_tags = dietaryMatch[1]
                    .split(',')
                    .map(tag => tag.trim())
                    .filter(tag => tag.length > 0);
            }
        }
        
        return recipe;
    }
       
    async switchAssistant(assistantId) {
        this.currentAssistant = assistantId;
        localStorage.setItem('mw_assistant', assistantId);
        
        return {
            success: true,
            assistant: {
                id: assistantId,
                name: this.getAssistantName(assistantId),
                greeting: this.getDefaultGreeting(assistantId)
            }
        };
    }

    async register(email, name, preferences) {
        try {
            const response = await fetch(`${this.baseUrl}/register-user`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, name, preferences })
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            
            if (data.success && data.token) {
                this.userToken = data.token;
                this.userId = data.user_id;
                localStorage.setItem('mw_token', data.token);
                localStorage.setItem('mw_user_id', data.user_id);
            }

            return data;
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    async updatePreferences(preferences) {
        try {
            const response = await fetch(`${this.baseUrl}/update-preferences`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(this.userToken && { 'Authorization': `Bearer ${this.userToken}` })
                },
                body: JSON.stringify({ user_id: this.userId, preferences })
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    async getMessageHistory(limit = 50) {
        try {
            const response = await fetch(
                `${this.baseUrl}/message-history?user_id=${this.userId}&limit=${limit}`,
                { headers: { ...(this.userToken && { 'Authorization': `Bearer ${this.userToken}` }) } }
            );

            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            return { success: false, messages: [], error: error.message };
        }
    }

    isAuthenticated() {
        return !!this.userToken && !this.isTokenExpired();
    }

    isTokenExpired() {
        if (!this.userToken) return true;
        try {
            const payload = JSON.parse(atob(this.userToken.split('.')[1]));
            return payload.exp * 1000 < Date.now();
        } catch (e) {
            return true;
        }
    }

    logout() {
        localStorage.removeItem('mw_token');
        localStorage.removeItem('mw_user_id');
        localStorage.removeItem('mw_assistant');
        this.userToken = null;
        this.userId = null;
    }

    getAssistantName(assistantId) {
        const names = { 'nona': 'Nona', 'dundee': 'Dundee', 'liam': 'Liam', 'maggie': 'Maggie' };
        return names[assistantId] || assistantId;
    }

    getDefaultGreeting(assistantId) {
        const greetings = {
            'nona': 'Ciao! Ready to cook something delicious today?',
            'dundee': "G'day! I'm Dundee. What's been getting you moving lately?",   // 2026-12-01a (Will)
            'liam': "Hi, I'm Liam. How has your day been so far?",   // 2026-12-07a (Will)
            'maggie': 'Hi! Let us create a nutrition plan that works for you.'
        };
        return greetings[assistantId] || 'Hello! How can I help you today?';
    }

    getCurrentAssistant() { return this.currentAssistant; }
    getUserId() { return this.userId; }
}

window.MWClient = new MediterraneanWellnessClient();
console.log('MW Client initialized - User:', window.MWClient.getUserId(), 'Session:', window.MWClient.sessionId, 'Assistant:', window.MWClient.getCurrentAssistant());
