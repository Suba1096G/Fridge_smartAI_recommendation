/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Mic,
  Refrigerator,
  Utensils,
  History,
  Settings,
  Trash2,
  ChefHat,
  AlertCircle,
  DoorOpen,
  DoorClosed,
  Loader2,
  ShoppingCart,
  BookOpen,
  LogOut,
  User,
  Plus,
  CheckCircle2,
  ChevronRight,
  ArrowRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI, Type } from "@google/genai";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';

// --- Types ---
interface InventoryItem {
  id: number;
  name: string;
  quantity: number;
  unit: string;
  category: string;
  threshold: number;
  added_at: string;
}

interface Preference {
  diet_type: string;
  family_size: number;
  disliked_items: string;
}

interface Recipe {
  id: number;
  name: string;
  ingredients: { name: string; amount: string }[];
  instructions: string;
  category: string;
}

interface MealPlan {
  breakfast: { name: string; ingredients: { name: string; amount: string }[]; instructions: string };
  lunch: { name: string; ingredients: { name: string; amount: string }[]; instructions: string };
  dinner: { name: string; ingredients: { name: string; amount: string }[]; instructions: string };
}

const queryClient = new QueryClient();

// --- Main App Component ---

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <FridgeApp />
    </QueryClientProvider>
  );
}

function FridgeApp() {
  const [user, setUser] = useState<{ email: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'inventory' | 'meals' | 'recipes' | 'grocery' | 'settings' | 'assistant'>('inventory');
  const [isDoorOpen, setIsDoorOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [mealPlan, setMealPlan] = useState<MealPlan | null>(null);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [searchIngredient, setSearchIngredient] = useState('cusins');

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const queryClient = useQueryClient();
  const ai = React.useMemo(() => {
    const keys = (process.env.GEMINI_API_KEY || '').split(',').map(k => k.trim()).filter(Boolean);
    const apiKey = keys.length > 0 ? keys[Math.floor(Math.random() * keys.length)] : '';
    return new GoogleGenAI({ apiKey });
  }, []);

  // --- Queries ---
  const { data: inventory = [] } = useQuery<InventoryItem[]>({
    queryKey: ['inventory'],
    queryFn: () => fetch('/api/inventory').then(res => res.json())
  });

  const { data: grocerySuggestions = [] } = useQuery<InventoryItem[]>({
    queryKey: ['grocery'],
    queryFn: () => fetch('/api/grocery-suggestions').then(res => res.json())
  });

  const { data: recipes = [] } = useQuery<Recipe[]>({
    queryKey: ['recipes'],
    queryFn: () => fetch('/api/recipes').then(res => res.json())
  });

  const { data: prefs } = useQuery<Preference>({
    queryKey: ['preferences'],
    queryFn: () => fetch('/api/preferences').then(res => res.json())
  });

  // --- Mutations ---
  const addInventoryMutation = useMutation({
    mutationFn: (items: any[]) => fetch('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['grocery'] });
    }
  });

  const cookMutation = useMutation({
    mutationFn: async (meal: any) => {
      // 1. Update inventory and history
      const cookRes = await fetch('/api/cook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meal_name: meal.name, ingredients: meal.ingredients })
      });
      if (!cookRes.ok) throw new Error('Failed to update inventory');

      // 2. Save to recipe library automatically
      const recipeRes = await fetch('/api/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: meal.name,
          ingredients: meal.ingredients,
          instructions: meal.instructions,
          category: 'AI Suggested'
        })
      });
      if (!recipeRes.ok) throw new Error('Failed to save recipe');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['grocery'] });
      queryClient.invalidateQueries({ queryKey: ['recipes'] });
      alert("Success! Inventory updated and recipe saved to your library.");
    },
    onError: (error: any) => {
      alert(`Error: ${error.message}`);
    }
  });

  const updatePrefsMutation = useMutation({
    mutationFn: (newPrefs: Preference) => fetch('/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newPrefs)
    }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['preferences'] })
  });

  // --- AI Logic ---
  const detectFoodFromImage = async (base64Image: string) => {
    setIsProcessing(true);
    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          {
            parts: [
              { text: "Identify all food items in this refrigerator. Return a JSON array of objects with 'name', 'quantity' (number), 'unit', and 'category'. Also, if you see any opaque containers (lunch boxes, bowls) where the contents are not visible, include an item with name 'Container' and category 'container'." },
              { inlineData: { mimeType: "image/jpeg", data: base64Image.split(',')[1] } }
            ]
          }
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
                category: { type: Type.STRING }
              },
              required: ["name", "quantity", "unit", "category"]
            }
          }
        }
      });

      const detectedItems = JSON.parse(response.text || '[]');
      const realFood = detectedItems.filter((i: any) => i.name.toLowerCase() !== 'container');
      const containers = detectedItems.filter((i: any) => i.name.toLowerCase() === 'container');

      if (realFood.length > 0) {
        addInventoryMutation.mutate(realFood);
      }

      if (containers.length > 0) {
        setTimeout(() => {
          setIsDoorOpen(false);
          setShowVoiceModal(true);
        }, 2000);
      }
    } catch (error) {
      console.error("Detection error:", error);
    } finally {
      setIsProcessing(false);
    }
  };

  const processVoiceInput = async (text: string) => {
    setIsProcessing(true);
    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `The user said: "${text}". Extract the food items mentioned. Return a JSON array of objects with 'name', 'quantity', 'unit', and 'category'.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
                category: { type: Type.STRING }
              },
              required: ["name", "quantity", "unit", "category"]
            }
          }
        }
      });

      const items = JSON.parse(response.text || '[]');
      if (items.length > 0) {
        addInventoryMutation.mutate(items);
      }
      setShowVoiceModal(false);
    } catch (error) {
      console.error("Voice processing error:", error);
    } finally {
      setIsProcessing(false);
    }
  };

  const generateMealPlan = async () => {
    setIsProcessing(true);
    try {
      const inventoryStr = inventory.length > 0
        ? `Current inventory: ${inventory.map(i => `${i.quantity} ${i.unit} of ${i.name}`).join(', ')}.`
        : "Inventory is currently empty.";

      const prompt = `Generate a daily meal plan (Breakfast, Lunch, Dinner) featuring a diverse variety of global cuisines.
      
      STRICTLY ADHERE TO THESE USER PREFERENCES:
      - Diet Type: ${prefs?.diet_type || 'No specific diet'}
      - Family Size: ${prefs?.family_size || 1} people
      - Avoid/Disliked Ingredients: ${prefs?.disliked_items || 'None'}

      ${inventoryStr} (Try to incorporate these if they fit the cuisine, but feel free to suggest recipes from any cuisine that match the dietary preferences).
      
      For each meal, provide: 'name', 'ingredients' (array of {name, amount}), and 'instructions'.`;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              breakfast: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  ingredients: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, amount: { type: Type.STRING } } } },
                  instructions: { type: Type.STRING }
                },
                required: ["name", "ingredients", "instructions"]
              },
              lunch: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  ingredients: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, amount: { type: Type.STRING } } } },
                  instructions: { type: Type.STRING }
                },
                required: ["name", "ingredients", "instructions"]
              },
              dinner: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  ingredients: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { name: { type: Type.STRING }, amount: { type: Type.STRING } } } },
                  instructions: { type: Type.STRING }
                },
                required: ["name", "ingredients", "instructions"]
              }
            }
          }
        }
      });

      setMealPlan(JSON.parse(response.text || '{}'));
      setActiveTab('meals');
    } catch (error) {
      console.error("Meal plan error:", error);
    } finally {
      setIsProcessing(false);
    }
  };

  const getRecommendations = async (ingredient: string) => {
    if (!ingredient) return;
    setIsProcessing(true);
    try {
      const prompt = `Act as an intelligent recipe recommendation assistant.
      Suggest recipes based on this single ingredient: ${ingredient}.
      Analyze common dishes that can be prepared using that ingredient, especially South Indian recipes.
      Requirements:
      1. Identify dishes that can be made using that ingredient.
      2. Prioritize common homemade recipes.
      3. Suggest at least 5 possible dishes.
      4. For each dish provide: 'name', 'description', 'additional_ingredients', and 'steps'.
      Focus mainly on South Indian recipes. Keep instructions simple.`;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                description: { type: Type.STRING },
                additional_ingredients: { type: Type.STRING },
                steps: { type: Type.STRING }
              },
              required: ["name", "description", "additional_ingredients", "steps"]
            }
          }
        }
      });

      setRecommendations(JSON.parse(response.text || '[]'));
      setActiveTab('assistant');
    } catch (error) {
      console.error("Recommendation error:", error);
    } finally {
      setIsProcessing(false);
    }
  };

  useEffect(() => {
    if (searchIngredient === 'cusins' && recommendations.length === 0) {
      getRecommendations('cusins');
    }
  }, []);

  // --- Simulation Helpers ---
  const toggleDoor = () => {
    const newState = !isDoorOpen;
    setIsDoorOpen(newState);
    if (newState) {
      navigator.mediaDevices.getUserMedia({ video: true }).then(stream => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      });
    } else {
      if (videoRef.current?.srcObject) {
        (videoRef.current.srcObject as MediaStream).getTracks().forEach(t => t.stop());
      }
    }
  };

  const captureAndAnalyze = () => {
    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext('2d');
      if (context) {
        context.drawImage(videoRef.current, 0, 0, 640, 480);
        detectFoodFromImage(canvasRef.current.toDataURL('image/jpeg'));
      }
    }
  };

  if (!user) {
    return <Login onLogin={() => setUser({ email: 'demo@fridgeai.com' })} />;
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans flex">
      {/* Sidebar Navigation */}
      <nav className="w-24 bg-white border-r border-zinc-200 flex flex-col items-center py-8 gap-8 sticky top-0 h-screen">
        <div className="p-3 bg-emerald-500 rounded-2xl text-white shadow-lg shadow-emerald-100">
          <Refrigerator size={28} />
        </div>
        <div className="flex flex-col gap-6 mt-8 flex-1">
          <NavIcon active={activeTab === 'inventory'} onClick={() => setActiveTab('inventory')} icon={<History size={22} />} label="Stock" />
          <NavIcon active={activeTab === 'meals'} onClick={() => setActiveTab('meals')} icon={<Utensils size={22} />} label="Plan" />
          <NavIcon active={activeTab === 'assistant'} onClick={() => setActiveTab('assistant')} icon={<ChefHat size={22} />} label="Assistant" />
          <NavIcon active={activeTab === 'recipes'} onClick={() => setActiveTab('recipes')} icon={<BookOpen size={22} />} label="Recipes" />
          <NavIcon active={activeTab === 'grocery'} onClick={() => setActiveTab('grocery')} icon={<ShoppingCart size={22} />} label="Shop" />
          <NavIcon active={activeTab === 'settings'} onClick={() => setActiveTab('settings')} icon={<Settings size={22} />} label="Prefs" />
        </div>
        <button onClick={() => setUser(null)} className="p-3 text-zinc-400 hover:text-red-500 transition-colors">
          <LogOut size={22} />
        </button>
      </nav>

      <div className="flex-1 flex flex-col">
        {/* Top Header */}
        <header className="h-20 bg-white border-b border-zinc-200 px-8 flex items-center justify-between sticky top-0 z-40">
          <div className="flex items-center gap-4">
            <h1 className="text-xl font-bold tracking-tight">FridgeAI Dashboard</h1>
            <span className="px-2 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-bold uppercase tracking-widest rounded">Pro Prototype</span>
          </div>
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2 px-4 py-2 bg-zinc-100 rounded-full">
              <div className={`w-2 h-2 rounded-full ${isDoorOpen ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-300'}`} />
              <span className="text-xs font-semibold text-zinc-600 uppercase tracking-wider">{isDoorOpen ? 'Door Open' : 'Door Closed'}</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-xs font-bold leading-none">Demo User</p>
                <p className="text-[10px] text-zinc-400">Premium Plan</p>
              </div>
              <div className="w-10 h-10 bg-zinc-200 rounded-full flex items-center justify-center">
                <User size={20} className="text-zinc-500" />
              </div>
            </div>
          </div>
        </header>

        <main className="p-8 max-w-6xl mx-auto w-full">
          {/* Quick Actions Bar */}
          <div className="flex gap-4 mb-8">
            <button
              onClick={toggleDoor}
              className={`flex-1 flex items-center justify-center gap-3 py-4 rounded-2xl font-bold transition-all ${isDoorOpen ? 'bg-red-500 text-white shadow-lg shadow-red-100' : 'bg-white border border-zinc-200 hover:border-emerald-500 hover:text-emerald-500'
                }`}
            >
              {isDoorOpen ? <DoorOpen size={20} /> : <DoorClosed size={20} />}
              {isDoorOpen ? 'Close Refrigerator' : 'Open Refrigerator'}
            </button>
            <button
              onClick={generateMealPlan}
              disabled={isProcessing || inventory.length === 0}
              className="flex-1 flex items-center justify-center gap-3 py-4 bg-emerald-500 text-white rounded-2xl font-bold hover:bg-emerald-600 disabled:opacity-50 shadow-lg shadow-emerald-100 transition-all"
            >
              {isProcessing ? <Loader2 className="animate-spin" size={20} /> : <ChefHat size={20} />}
              Generate AI Meal Plan
            </button>
          </div>

          <div className="grid grid-cols-12 gap-8">
            {/* Camera Feed Section (Always visible if door open) */}
            {isDoorOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="col-span-12 bg-white rounded-3xl p-6 border border-zinc-200 shadow-sm mb-8"
              >
                <div className="flex justify-between items-center mb-4">
                  <h2 className="text-sm font-bold uppercase tracking-widest text-zinc-400">Internal Vision System</h2>
                  <div className="flex gap-2">
                    <span className="px-3 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-bold rounded-full">AI Active</span>
                  </div>
                </div>
                <div className="relative aspect-video bg-zinc-900 rounded-2xl overflow-hidden">
                  <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover" />
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-64 h-64 border-2 border-emerald-500/30 rounded-3xl" />
                  </div>
                  <div className="absolute bottom-6 left-1/2 -translate-x-1/2 w-full px-6">
                    <button
                      onClick={captureAndAnalyze}
                      disabled={isProcessing}
                      className="w-full py-4 bg-white text-black rounded-2xl font-bold flex items-center justify-center gap-3 shadow-2xl hover:bg-zinc-50 transition-all"
                    >
                      {isProcessing ? <Loader2 className="animate-spin" size={20} /> : <Camera size={20} />}
                      Capture & Sync Inventory
                    </button>
                  </div>
                </div>
                <canvas ref={canvasRef} width="640" height="480" className="hidden" />
              </motion.div>
            )}

            {/* Dynamic Content Section */}
            <div className="col-span-12">
              <AnimatePresence mode="wait">
                {activeTab === 'inventory' && (
                  <motion.div key="inventory" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="flex justify-between items-end mb-6">
                      <div>
                        <h2 className="text-2xl font-bold">Current Stock</h2>
                        <p className="text-sm text-zinc-400">Automatically tracked via Computer Vision</p>
                      </div>
                      <div className="flex gap-2">
                        <div className="px-4 py-2 bg-white border border-zinc-200 rounded-xl text-xs font-bold">
                          {inventory.length} Items
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {inventory.map((item: InventoryItem) => (
                        <InventoryCard key={item.id} item={item} />
                      ))}
                      {inventory.length === 0 && (
                        <div className="col-span-full py-20 text-center bg-white rounded-3xl border border-dashed border-zinc-200">
                          <AlertCircle className="mx-auto text-zinc-300 mb-4" size={40} />
                          <p className="text-zinc-400 font-medium">Your refrigerator is empty.</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}

                {activeTab === 'meals' && (
                  <motion.div key="meals" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="mb-8">
                      <h2 className="text-2xl font-bold">AI Meal Plan</h2>
                      <p className="text-sm text-zinc-400">Personalized daily recommendations</p>
                    </div>
                    {!mealPlan ? (
                      <div className="py-20 text-center bg-white rounded-3xl border border-dashed border-zinc-200">
                        <ChefHat className="mx-auto text-zinc-300 mb-4" size={40} />
                        <p className="text-zinc-400 font-medium mb-6">No meal plan generated for today.</p>
                        <button onClick={generateMealPlan} className="px-8 py-3 bg-emerald-500 text-white rounded-full font-bold shadow-lg shadow-emerald-100">
                          Generate Plan
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        {mealPlan.breakfast && <MealSection title="Breakfast" meal={mealPlan.breakfast} onCook={() => cookMutation.mutate(mealPlan.breakfast)} isLoading={cookMutation.isPending} />}
                        {mealPlan.lunch && <MealSection title="Lunch" meal={mealPlan.lunch} onCook={() => cookMutation.mutate(mealPlan.lunch)} isLoading={cookMutation.isPending} />}
                        {mealPlan.dinner && <MealSection title="Dinner" meal={mealPlan.dinner} onCook={() => cookMutation.mutate(mealPlan.dinner)} isLoading={cookMutation.isPending} />}
                      </div>
                    )}
                  </motion.div>
                )}

                {activeTab === 'assistant' && (
                  <motion.div key="assistant" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="mb-8">
                      <h2 className="text-2xl font-bold">Recipe Assistant</h2>
                      <p className="text-sm text-zinc-400">South Indian recipe recommendations by ingredient</p>
                    </div>

                    <div className="bg-white rounded-[40px] p-10 border border-zinc-200 shadow-sm mb-8">
                      <div className="flex flex-col md:flex-row gap-4">
                        <div className="flex-1 relative">
                          <input
                            type="text"
                            value={searchIngredient}
                            onChange={(e) => setSearchIngredient(e.target.value)}
                            placeholder="Enter a single ingredient (e.g. Coconut)"
                            className="w-full pl-12 pr-4 py-4 bg-zinc-50 rounded-2xl border border-zinc-200 focus:ring-2 focus:ring-emerald-500 outline-none font-bold"
                          />
                          <Utensils className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={20} />
                        </div>
                        <button
                          onClick={() => getRecommendations(searchIngredient)}
                          disabled={isProcessing || !searchIngredient}
                          className="px-10 py-4 bg-black text-white rounded-2xl font-bold hover:bg-zinc-800 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                        >
                          {isProcessing ? <Loader2 className="animate-spin" size={20} /> : <ArrowRight size={20} />}
                          Get Suggestions
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-6">
                      {recommendations.length > 0 ? (
                        recommendations.map((rec, idx) => (
                          <motion.div
                            key={idx}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: idx * 0.1 }}
                            className="bg-white rounded-[40px] p-8 border border-zinc-200 shadow-sm"
                          >
                            <div className="flex flex-col lg:flex-row gap-8">
                              <div className="flex-1">
                                <div className="flex items-center gap-3 mb-4">
                                  <span className="w-8 h-8 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center font-bold text-sm">{idx + 1}</span>
                                  <h3 className="text-2xl font-bold">{rec.name}</h3>
                                </div>
                                <p className="text-zinc-500 mb-6 leading-relaxed italic">{rec.description}</p>

                                <div className="mb-6">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-3">Additional Ingredients</h4>
                                  <p className="text-sm font-medium text-zinc-700">{rec.additional_ingredients}</p>
                                </div>
                              </div>

                              <div className="flex-1 bg-zinc-50 rounded-3xl p-6">
                                <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-4">Simple Steps</h4>
                                <p className="text-sm text-zinc-600 leading-relaxed whitespace-pre-wrap">{rec.steps}</p>
                              </div>
                            </div>
                          </motion.div>
                        ))
                      ) : !isProcessing && (
                        <div className="py-20 text-center bg-white rounded-3xl border border-dashed border-zinc-200">
                          <ChefHat className="mx-auto text-zinc-300 mb-4" size={40} />
                          <p className="text-zinc-400 font-medium">Enter an ingredient above to see South Indian recipe ideas.</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}

                {activeTab === 'recipes' && (
                  <motion.div key="recipes" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="flex justify-between items-end mb-6">
                      <div>
                        <h2 className="text-2xl font-bold">Recipe Library</h2>
                        <p className="text-sm text-zinc-400">Saved and suggested recipes</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {recipes.map(recipe => (
                        <div key={recipe.id} className="bg-white rounded-3xl p-6 border border-zinc-200 shadow-sm">
                          <div className="flex justify-between items-start mb-4">
                            <h3 className="text-lg font-bold">{recipe.name}</h3>
                            <span className="px-3 py-1 bg-zinc-100 text-zinc-500 text-[10px] font-bold uppercase rounded-full">{recipe.category}</span>
                          </div>
                          <p className="text-sm text-zinc-500 line-clamp-2 mb-4">{recipe.instructions}</p>
                          <button
                            onClick={() => setSelectedRecipe(recipe)}
                            className="w-full py-3 bg-zinc-100 text-zinc-600 rounded-xl font-bold text-sm hover:bg-zinc-200 transition-colors"
                          >
                            View Full Recipe
                          </button>
                        </div>
                      ))}
                      {recipes.length === 0 && (
                        <div className="col-span-full py-20 text-center bg-white rounded-3xl border border-dashed border-zinc-200">
                          <BookOpen className="mx-auto text-zinc-300 mb-4" size={40} />
                          <p className="text-zinc-400 font-medium">No recipes saved yet.</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}

                {activeTab === 'grocery' && (
                  <motion.div key="grocery" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="mb-8">
                      <h2 className="text-2xl font-bold">Grocery Suggestions</h2>
                      <p className="text-sm text-zinc-400">Items running low in your inventory</p>
                    </div>
                    <div className="space-y-4">
                      {grocerySuggestions.map(item => (
                        <div key={item.id} className="bg-white rounded-2xl p-6 border border-zinc-200 flex items-center justify-between shadow-sm">
                          <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-red-50 text-red-500 rounded-xl flex items-center justify-center">
                              <AlertCircle size={24} />
                            </div>
                            <div>
                              <h3 className="font-bold">{item.name}</h3>
                              <p className="text-xs text-zinc-400">Current: {item.quantity} {item.unit} (Threshold: {item.threshold})</p>
                            </div>
                          </div>
                          <button className="flex items-center gap-2 px-6 py-2 bg-emerald-500 text-white rounded-full text-sm font-bold shadow-lg shadow-emerald-100">
                            <Plus size={16} />
                            Add to List
                          </button>
                        </div>
                      ))}
                      {grocerySuggestions.length === 0 && (
                        <div className="py-20 text-center bg-white rounded-3xl border border-dashed border-zinc-200">
                          <CheckCircle2 className="mx-auto text-emerald-300 mb-4" size={40} />
                          <p className="text-zinc-400 font-medium">All items are well stocked!</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}

                {activeTab === 'settings' && (
                  <motion.div key="settings" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
                    <div className="mb-8">
                      <h2 className="text-2xl font-bold">Preferences</h2>
                      <p className="text-sm text-zinc-400">Customize your AI experience</p>
                    </div>
                    <div className="bg-white rounded-3xl p-8 border border-zinc-200 shadow-sm max-w-2xl">
                      <div className="space-y-6">
                        <div className="grid grid-cols-2 gap-6">
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-2">Dietary Preference</label>
                            <select
                              value={prefs?.diet_type || 'Veg'}
                              onChange={(e) => updatePrefsMutation.mutate({ ...(prefs || { diet_type: 'Veg', family_size: 2, disliked_items: '' }), diet_type: e.target.value })}
                              className="w-full p-4 bg-zinc-50 rounded-2xl border border-zinc-200 focus:ring-2 focus:ring-emerald-500 outline-none font-bold"
                            >
                              <option>Veg</option>
                              <option>Non-Veg</option>
                              <option>Vegan</option>
                              <option>Keto</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-2">Family Size</label>
                            <input
                              type="number"
                              value={prefs?.family_size || 2}
                              onChange={(e) => updatePrefsMutation.mutate({ ...(prefs || { diet_type: 'Veg', family_size: 2, disliked_items: '' }), family_size: parseInt(e.target.value) || 2 })}
                              className="w-full p-4 bg-zinc-50 rounded-2xl border border-zinc-200 outline-none font-bold"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-2">Disliked Ingredients</label>
                          <input
                            type="text"
                            value={prefs?.disliked_items || ''}
                            onChange={(e) => updatePrefsMutation.mutate({ ...(prefs || { diet_type: 'Veg', family_size: 2, disliked_items: '' }), disliked_items: e.target.value })}
                            placeholder="e.g. Mushrooms, Olives"
                            className="w-full p-4 bg-zinc-50 rounded-2xl border border-zinc-200 outline-none font-bold"
                          />
                        </div>
                        <div className="pt-4">
                          <button className="w-full py-4 bg-black text-white rounded-2xl font-bold hover:bg-zinc-800 transition-all">
                            Save Preferences
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </main>
      </div>

      {/* Recipe Detail Modal */}
      <AnimatePresence>
        {selectedRecipe && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="bg-white rounded-[40px] w-full max-w-2xl max-h-[90vh] overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="p-8 border-b border-zinc-100 flex justify-between items-start">
                <div>
                  <span className="px-3 py-1 bg-zinc-100 text-zinc-500 text-[10px] font-bold uppercase rounded-full mb-2 inline-block">
                    {selectedRecipe.category}
                  </span>
                  <h2 className="text-3xl font-bold tracking-tight">{selectedRecipe.name}</h2>
                </div>
                <button
                  onClick={() => setSelectedRecipe(null)}
                  className="p-2 hover:bg-zinc-100 rounded-full transition-colors"
                >
                  <Plus className="rotate-45 text-zinc-400" size={24} />
                </button>
              </div>

              <div className="p-8 overflow-y-auto custom-scrollbar">
                <div className="mb-8">
                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-4">Ingredients</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {Array.isArray(selectedRecipe.ingredients) ? selectedRecipe.ingredients.map((ing: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between p-3 bg-zinc-50 rounded-xl">
                        <span className="font-medium text-sm">{ing.name}</span>
                        <span className="text-zinc-400 text-xs font-bold">{ing.amount}</span>
                      </div>
                    )) : (
                      <p className="text-sm text-zinc-400 italic">No ingredients listed.</p>
                    )}
                  </div>
                </div>

                <div>
                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-4">Instructions</h4>
                  <div className="prose prose-zinc max-w-none">
                    <p className="text-zinc-600 leading-relaxed whitespace-pre-wrap">
                      {selectedRecipe.instructions}
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-8 bg-zinc-50 border-t border-zinc-100">
                <button
                  onClick={() => setSelectedRecipe(null)}
                  className="w-full py-4 bg-black text-white rounded-2xl font-bold hover:bg-zinc-800 transition-all"
                >
                  Close Recipe
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Voice Assistant Modal */}
      <AnimatePresence>
        {showVoiceModal && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/60 backdrop-blur-md z-[100] flex items-center justify-center p-4">
            <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} className="bg-white w-full max-w-md rounded-[40px] p-12 text-center shadow-2xl">
              <div className="w-24 h-24 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-8 relative">
                <Mic size={40} />
                <div className="absolute inset-0 bg-emerald-500/20 rounded-full animate-ping" />
              </div>
              <h2 className="text-2xl font-bold mb-4">Container Detected</h2>
              <p className="text-zinc-500 mb-10 leading-relaxed">"I noticed you placed a container inside. What food is in it?"</p>
              <div className="space-y-4">
                <button
                  onClick={() => {
                    const text = prompt("Voice Simulation: What's in the container?");
                    if (text) processVoiceInput(text);
                  }}
                  className="w-full py-5 bg-emerald-500 text-white rounded-2xl font-bold flex items-center justify-center gap-3 shadow-xl shadow-emerald-100"
                >
                  <Mic size={20} />
                  Answer via Voice
                </button>
                <button onClick={() => setShowVoiceModal(false)} className="w-full py-5 bg-zinc-100 text-zinc-500 rounded-2xl font-bold">
                  Skip for now
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// --- Subcomponents ---

function Login({ onLogin }: { onLogin: () => void }) {
  return (
    <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-md bg-white rounded-[40px] p-12 shadow-xl border border-zinc-200">
        <div className="w-16 h-16 bg-emerald-500 rounded-2xl flex items-center justify-center text-white mb-8 shadow-lg shadow-emerald-100">
          <Refrigerator size={32} />
        </div>
        <h1 className="text-3xl font-bold mb-2">Welcome to FridgeAI</h1>
        <p className="text-zinc-400 mb-10">Sign in to manage your smart kitchen.</p>
        <div className="space-y-4">
          <button onClick={onLogin} className="w-full py-4 bg-black text-white rounded-2xl font-bold flex items-center justify-center gap-3 hover:bg-zinc-800 transition-all">
            <img src="https://www.google.com/favicon.ico" className="w-5 h-5" alt="Google" />
            Continue with Google
          </button>
          <div className="relative py-4">
            <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-zinc-100"></div></div>
            <div className="relative flex justify-center text-xs uppercase tracking-widest text-zinc-300"><span className="bg-white px-4">Or Demo Access</span></div>
          </div>
          <button onClick={onLogin} className="w-full py-4 bg-zinc-100 text-zinc-600 rounded-2xl font-bold hover:bg-zinc-200 transition-all">
            Enter as Guest
          </button>
        </div>
        <p className="mt-10 text-center text-xs text-zinc-300">
          By continuing, you agree to our <span className="underline">Terms</span> and <span className="underline">Privacy Policy</span>.
        </p>
      </motion.div>
    </div>
  );
}

const NavIcon: React.FC<{ active: boolean, icon: React.ReactNode, label: string, onClick: () => void }> = ({ active, icon, label, onClick }) => {
  return (
    <button onClick={onClick} className={`flex flex-col items-center gap-1 transition-all group ${active ? 'text-emerald-500' : 'text-zinc-300 hover:text-zinc-500'}`}>
      <div className={`p-3 rounded-2xl transition-all ${active ? 'bg-emerald-50 shadow-sm' : 'group-hover:bg-zinc-50'}`}>
        {icon}
      </div>
      <span className="text-[10px] font-bold uppercase tracking-tighter">{label}</span>
    </button>
  );
}

const InventoryCard: React.FC<{ item: InventoryItem }> = ({ item }) => {
  const isLow = item.quantity <= item.threshold;
  return (
    <div className="bg-white p-6 rounded-3xl border border-zinc-200 shadow-sm hover:shadow-md transition-all group">
      <div className="flex justify-between items-start mb-4">
        <span className="px-3 py-1 bg-zinc-100 text-zinc-500 text-[10px] font-bold uppercase tracking-widest rounded-full">{item.category}</span>
        {isLow && <span className="px-2 py-1 bg-red-50 text-red-500 text-[8px] font-bold uppercase rounded">Low Stock</span>}
      </div>
      <h3 className="text-lg font-bold mb-1">{item.name}</h3>
      <div className="flex items-end justify-between">
        <p className="text-2xl font-bold text-zinc-800">{item.quantity} <span className="text-sm font-medium text-zinc-400 uppercase">{item.unit}</span></p>
        <button className="p-2 text-zinc-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all">
          <Trash2 size={18} />
        </button>
      </div>
    </div>
  );
}

const MealSection: React.FC<{ title: string, meal: any, onCook: () => void, isLoading?: boolean }> = ({ title, meal, onCook, isLoading }) => {
  if (!meal) return null;
  return (
    <div className="bg-white rounded-[40px] p-10 border border-zinc-200 shadow-sm">
      <div className="flex justify-between items-start mb-8">
        <div>
          <span className="px-4 py-1 bg-emerald-50 text-emerald-600 text-[10px] font-bold uppercase tracking-widest rounded-full mb-3 inline-block">{title}</span>
          <h3 className="text-3xl font-bold tracking-tight">{meal.name}</h3>
        </div>
        <button
          onClick={onCook}
          disabled={isLoading}
          className={`px-8 py-3 rounded-full font-bold transition-all ${isLoading ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed' : 'bg-black text-white hover:bg-zinc-800'}`}
        >
          {isLoading ? 'Processing...' : 'Cook Now'}
        </button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
        <div>
          <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-6">Ingredients Needed</h4>
          <div className="space-y-3">
            {meal.ingredients?.map((ing: any, idx: number) => (
              <div key={idx} className="flex items-center justify-between py-3 border-b border-zinc-100">
                <span className="font-medium">{ing?.name}</span>
                <span className="text-zinc-400 font-bold">{ing?.amount}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h4 className="text-[10px] font-bold uppercase tracking-widest text-zinc-400 mb-6">Instructions</h4>
          <p className="text-zinc-500 leading-relaxed text-sm">{meal.instructions}</p>
        </div>
      </div>
    </div>
  );
}
