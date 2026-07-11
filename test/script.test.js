const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class FakeClassList {
    constructor(element) {
        this.element = element;
        this.classes = new Set();
    }

    add(...classes) {
        classes.forEach(className => this.classes.add(className));
        this.element.className = [...this.classes].join(' ');
    }

    remove(...classes) {
        classes.forEach(className => this.classes.delete(className));
        this.element.className = [...this.classes].join(' ');
    }

    contains(className) {
        return this.classes.has(className);
    }

    toggle(className) {
        if (this.contains(className)) {
            this.remove(className);
            return false;
        }

        this.add(className);
        return true;
    }
}

class FakeElement {
    constructor(tagName = 'div') {
        this.tagName = tagName.toUpperCase();
        this.children = [];
        this.listeners = {};
        this.style = {};
        this.dataset = {};
        this.value = '';
        this.textContent = '';
        this._innerHTML = '';
        this.disabled = false;
        this.parentNode = null;
        this.className = '';
        this.classList = new FakeClassList(this);
    }

    set innerHTML(value) {
        this._innerHTML = value;
        if (value === '') {
            this.children = [];
        }
    }

    get innerHTML() {
        return this._innerHTML;
    }

    addEventListener(type, listener) {
        this.listeners[type] ||= [];
        this.listeners[type].push(listener);
    }

    dispatch(type, properties = {}) {
        const event = {
            target: this,
            preventDefault() {},
            ...properties
        };
        (this.listeners[type] || []).forEach(listener => listener.call(this, event));
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    remove() {
        if (this.parentNode) {
            this.parentNode.children = this.parentNode.children.filter(child => child !== this);
        }
    }

    setAttribute(name, value) {
        this[name] = value;
    }

    querySelector(selector) {
        if (selector === 'span') {
            return this.span;
        }

        if (selector === '.ingredient-name') {
            return this.ingredientNameElement;
        }

        return null;
    }

    scrollIntoView(options) {
        this.scrollOptions = options;
    }
}

function createHarness() {
    const elements = new Map();
    const ingredientTags = [];
    const stars = Array.from({ length: 5 }, (_, index) => {
        const star = new FakeElement('i');
        star.dataset.rating = String(index + 1);
        return star;
    });
    const body = new FakeElement('body');
    const documentListeners = {};
    const timers = [];
    const storage = new Map();

    const document = {
        body,
        addEventListener(type, listener) {
            documentListeners[type] ||= [];
            documentListeners[type].push(listener);
        },
        createElement(tagName) {
            return new FakeElement(tagName);
        },
        getElementById(id) {
            if (!elements.has(id)) {
                const element = new FakeElement();
                element.id = id;
                elements.set(id, element);
            }
            return elements.get(id);
        },
        querySelectorAll(selector) {
            if (selector === '.rating-stars i') {
                return stars;
            }
            if (selector === '.ingredient-tag') {
                return ingredientTags;
            }
            if (selector === '.notification') {
                return body.children.filter(child => child.className.includes('notification'));
            }
            return [];
        }
    };

    const localStorage = {
        getItem(key) {
            return storage.has(key) ? storage.get(key) : null;
        },
        setItem(key, value) {
            storage.set(key, value);
        }
    };

    const context = vm.createContext({
        console,
        document,
        localStorage,
        setTimeout(callback) {
            timers.push(callback);
            return timers.length;
        },
        clearTimeout() {}
    });

    const scriptPath = path.join(__dirname, '..', 'script.js');
    const source = fs.readFileSync(scriptPath, 'utf8');
    new vm.Script(source, { filename: scriptPath }).runInContext(context);

    return {
        body,
        context,
        document,
        documentListeners,
        elements,
        ingredientTags,
        localStorage,
        stars,
        storage,
        flushTimer() {
            const timer = timers.shift();
            if (timer) {
                timer();
            }
        },
        run(code) {
            return vm.runInContext(code, context);
        }
    };
}

test('loads and saves custom ingredients and recipe history', () => {
    const harness = createHarness();
    harness.storage.set('smoothieIngredients', JSON.stringify({
        fruits: ['ドラゴンフルーツ'],
        veggies: ['小松菜'],
        liquids: ['甘酒']
    }));
    harness.storage.set('smoothieHistory', JSON.stringify([{ name: '保存済み' }]));

    harness.context.loadIngredientsFromStorage();
    harness.context.loadUserPreferences();

    assert.equal(harness.run("currentIngredients.fruits.at(-1)"), 'ドラゴンフルーツ');
    assert.equal(harness.run("currentIngredients.veggies.at(-1)"), '小松菜');
    assert.equal(harness.run("currentIngredients.liquids.at(-1)"), '甘酒');
    assert.equal(harness.run('recipeHistory[0].name'), '保存済み');

    harness.context.saveIngredientsToStorage();
    harness.context.saveUserPreferences();

    assert.deepEqual(
        JSON.parse(harness.storage.get('smoothieIngredients')),
        { fruits: ['ドラゴンフルーツ'], veggies: ['小松菜'], liquids: ['甘酒'] }
    );
    assert.deepEqual(JSON.parse(harness.storage.get('smoothieHistory')), [{ name: '保存済み' }]);
});

test('initializes, selects, and removes ingredients', () => {
    const harness = createHarness();
    harness.context.initializeIngredients();

    const fruitList = harness.document.getElementById('fruits-list');
    assert.equal(fruitList.children.length, 12);
    assert.match(fruitList.children[0].innerHTML, /バナナ/);

    const ingredientElement = fruitList.children[0];
    harness.context.toggleIngredient('fruits', 'バナナ', ingredientElement);
    assert.equal(harness.run("selectedIngredients.fruits.includes('バナナ')"), true);
    assert.equal(ingredientElement.classList.contains('selected'), true);

    ingredientElement.dispatch('keydown', { key: 'Enter' });
    assert.equal(harness.run("selectedIngredients.fruits.includes('バナナ')"), false);

    harness.context.removeIngredient('バナナ', 'fruits');
    assert.equal(harness.run("currentIngredients.fruits.includes('バナナ')"), false);
    assert.equal(fruitList.children.length, 11);
});

test('validates and adds custom ingredients', () => {
    const harness = createHarness();
    const input = harness.document.getElementById('custom-ingredient-input');
    const select = harness.document.getElementById('custom-ingredient-category');
    select.value = 'fruits';

    harness.context.addCustomIngredient();
    assert.match(harness.body.children.at(-1).innerHTML, /材料名を入力/);

    input.value = 'バナナ';
    harness.context.addCustomIngredient();
    assert.match(harness.body.children.at(-1).innerHTML, /既に存在/);

    input.value = '桃';
    harness.context.addCustomIngredient();
    assert.equal(harness.run("currentIngredients.fruits.includes('桃')"), true);
    assert.equal(input.value, '');
    assert.equal(harness.context.getCategoryName('fruits'), 'フルーツ');
    assert.equal(harness.context.getCategoryName('other'), 'other');
});

test('updates quantities and creates deterministic recipes', () => {
    const harness = createHarness();
    const fruitInput = harness.document.getElementById('fruits-count');
    fruitInput.value = '2';

    harness.context.adjustQuantity('fruits', 1);
    assert.equal(fruitInput.value, 3);
    assert.equal(harness.run('quantitySettings.fruits'), 3);

    fruitInput.value = '5';
    harness.context.adjustQuantity('fruits', 1);
    assert.equal(fruitInput.value, '5');

    harness.context.updateQuantityInputs();
    assert.equal(harness.document.getElementById('veggies-count').value, 1);

    harness.run('Math.random = () => 0');
    const recipe = harness.context.createRecipe();
    assert.equal(recipe.name, 'トロピカルパラダイス');
    assert.equal(recipe.ingredients.fruits.length, 3);
    assert.deepEqual(
        JSON.parse(JSON.stringify(recipe.ingredients.fruits[0])),
        { name: 'バナナ', measurement: '1本 (約120g)' }
    );
    assert.equal(harness.context.getMeasurement('桃', 'fruits'), '適量');
});

test('renders recipes, dates, search results, and ingredient panel state', () => {
    const harness = createHarness();
    const recipe = {
        name: 'テストスムージー',
        ingredients: {
            fruits: [{ name: 'バナナ', measurement: '1本' }],
            veggies: [{ name: 'ケール', measurement: '2枚' }],
            liquids: [{ name: '水', measurement: '1カップ' }]
        }
    };
    harness.context.displayRecipe(recipe);
    assert.match(harness.document.getElementById('recipe-content').innerHTML, /テストスムージー/);

    harness.context.updateRecipeDate();
    assert.notEqual(harness.document.getElementById('recipe-date').textContent, '');

    const toggle = harness.document.getElementById('toggle-ingredients');
    toggle.span = new FakeElement('span');
    harness.context.toggleIngredientsPanel();
    assert.equal(toggle.span.textContent, '材料管理を閉じる');
    harness.context.toggleIngredientsPanel();
    assert.equal(toggle.span.textContent, '材料管理');

    const matchingTag = new FakeElement();
    matchingTag.ingredientNameElement = { textContent: 'バナナ' };
    const hiddenTag = new FakeElement();
    hiddenTag.ingredientNameElement = { textContent: 'ケール' };
    harness.ingredientTags.push(matchingTag, hiddenTag);
    harness.context.handleSearch({ target: { value: 'バナ' } });
    assert.equal(matchingTag.style.display, 'flex');
    assert.equal(hiddenTag.style.display, 'none');
});

test('handles ratings, recipe saving, and history display', () => {
    const harness = createHarness();
    harness.context.setRating(3);
    assert.equal(harness.run('currentRating'), 3);
    assert.equal(harness.stars[2].classList.contains('active'), true);
    assert.equal(harness.stars[3].classList.contains('active'), false);

    harness.context.highlightStars(2);
    assert.equal(harness.stars[1].style.color, 'var(--star-color)');
    assert.equal(harness.stars[2].style.color, '#ddd');
    harness.context.resetStars();

    harness.context.saveRecipe();
    assert.match(harness.body.children.at(-1).innerHTML, /保存するレシピがありません/);

    harness.run(`
        currentRecipe = {
            name: '履歴テスト',
            date: '2026/7/11',
            ingredients: { fruits: [], veggies: [], liquids: [] }
        };
        recipeHistory = Array.from({ length: 20 }, (_, index) => ({
            name: 'レシピ' + index,
            savedAt: '2026-07-11T00:00:00.000Z'
        }));
    `);
    harness.context.saveRecipe();
    assert.equal(harness.run('recipeHistory.length'), 20);
    assert.equal(harness.run('recipeHistory[0].rating'), 3);

    harness.context.showHistory();
    assert.match(harness.document.getElementById('history-list').innerHTML, /履歴テスト/);
    assert.equal(harness.document.getElementById('history-modal').style.display, 'block');
    harness.context.hideHistory();
    assert.equal(harness.document.getElementById('history-modal').style.display, 'none');

    harness.run('recipeHistory = []');
    harness.context.showHistory();
    assert.match(harness.document.getElementById('history-list').innerHTML, /保存されたレシピがありません/);
});

test('loads recipes from history and performs smooth scrolling', () => {
    const harness = createHarness();
    harness.run(`
        recipeHistory = [{
            name: '読み込みテスト',
            rating: 4,
            ingredients: { fruits: [], veggies: [], liquids: [] }
        }];
    `);

    harness.context.loadRecipeFromHistory(0);
    assert.equal(harness.run('currentRecipe.name'), '読み込みテスト');
    assert.equal(harness.run('currentRating'), 4);
    assert.match(harness.document.getElementById('recipe-content').innerHTML, /読み込みテスト/);
    assert.equal(harness.document.getElementById('recipe-actions').style.display, 'flex');

    const element = new FakeElement();
    harness.context.smoothScrollTo(element);
    assert.equal(element.scrollOptions.behavior, 'smooth');
    assert.equal(element.scrollOptions.block, 'start');
});

test('wires event listeners and keyboard shortcuts', () => {
    const harness = createHarness();
    const toggle = harness.document.getElementById('toggle-ingredients');
    toggle.span = new FakeElement('span');
    harness.context.setupEventListeners();
    harness.context.setupKeyboardNavigation();

    harness.document.getElementById('fruits-count').value = '4';
    harness.document.getElementById('fruits-count').dispatch('change');
    assert.equal(harness.run('quantitySettings.fruits'), 4);

    harness.stars[4].dispatch('click');
    assert.equal(harness.run('currentRating'), 5);

    harness.document.getElementById('ingredients-panel').classList.add('active');
    const documentEvent = harness.documentListeners.keydown[0];
    documentEvent({ key: 'Escape', ctrlKey: false, preventDefault() {} });
    assert.equal(harness.document.getElementById('ingredients-panel').classList.contains('active'), false);
});

test('generates recipes after the loading delay', () => {
    const harness = createHarness();
    harness.run('Math.random = () => 0');
    const generateButton = harness.document.getElementById('generate-recipe-btn');

    harness.context.generateRecipe();
    assert.equal(generateButton.disabled, true);
    assert.match(harness.document.getElementById('recipe-content').innerHTML, /作成中/);

    harness.flushTimer();
    assert.equal(generateButton.disabled, false);
    assert.equal(harness.run('currentRecipe.name'), 'トロピカルパラダイス');
    assert.equal(harness.document.getElementById('recipe-actions').style.display, 'flex');
});
